defmodule Payroll.Shifts do
  @moduledoc """
  Company-scoped shift CRUD + the lookup helpers that downstream
  attendance / reminder / auto-checkout logic uses to read the
  current cutoffs for a given shift code.

  Soft-delete model: `delete_shift/2` flips `active = false` rather
  than removing the row, so payslip snapshots and audit logs that
  reference older shift codes keep their meaning.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.Shifts.Shift
  alias Payroll.HR.Employee

  @doc """
  List active shifts for the scope's company, ordered by sort_order
  then name. The Daily Attendance page and the Team Timings panel
  both use this — they should always render shifts in the same order.
  """
  def list_active(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(s in Shift,
      where: s.company_id == ^company_id and s.active == true,
      order_by: [asc: s.sort_order, asc: s.name]
    )
    |> Repo.all()
  end

  @doc """
  Like `list_active/1` but includes deactivated shifts too. Used by
  audit / admin tooling, not the regular UI.
  """
  def list_all(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(s in Shift,
      where: s.company_id == ^company_id,
      order_by: [asc: s.sort_order, asc: s.name]
    )
    |> Repo.all()
  end

  def get_shift!(%Scope{} = scope, id) do
    company_id = Scope.company_id(scope)
    Repo.get_by!(Shift, id: id, company_id: company_id)
  end

  @doc """
  Single shift by its `code`. Returns nil if no row exists or if the
  shift is deactivated. The attendance / reminder code paths use this
  to resolve `employee.shift` (a code) to the current timings.

  Caching this in process memory was tempting but the read path is
  cheap (one row, indexed lookup) and we want admin edits to take
  effect on the next request — no cache invalidation logic to debug
  later.
  """
  def get_active_shift(company_id, code)
      when is_integer(company_id) and is_binary(code) do
    Repo.one(
      from s in Shift,
        where:
          s.company_id == ^company_id and s.code == ^code and s.active == true,
        limit: 1
    )
  end

  def get_active_shift(_, _), do: nil

  @doc """
  Create a new shift. Sort order defaults to "after every existing
  shift" so the new team appears last in the Daily Attendance grid;
  admin can reorder afterwards (future work, not in this cut).
  """
  def create_shift(%Scope{} = scope, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    next_sort =
      Repo.one(
        from s in Shift,
          where: s.company_id == ^company_id,
          select: coalesce(max(s.sort_order), 0)
      ) || 0

    attrs =
      attrs
      |> stringify()
      |> Map.put_new("company_id", company_id)
      |> Map.put_new("sort_order", next_sort + 1)

    %Shift{}
    |> Shift.changeset(attrs)
    |> Repo.insert()
  end

  def update_shift(%Scope{} = scope, %Shift{} = shift, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")

    # `code` and `company_id` are deliberately stripped from the
    # update path — renaming the code would orphan every employee
    # whose `shift` field points at the old value. The "rename"
    # admin actually wants is a `name` change (display label),
    # which is allowed.
    attrs =
      attrs
      |> stringify()
      |> Map.drop(["code", "company_id"])

    shift
    |> Shift.changeset(Map.merge(stringify(Map.from_struct(shift)), attrs))
    |> Repo.update()
  end

  @doc """
  Soft-delete by flipping `active = false`. Blocked if there are
  still active employees assigned to this shift code — admin must
  move them to a different shift first. Returns
  `{:error, {:employees_assigned, count}}` in that case so the UI
  can show a friendly message.
  """
  def delete_shift(%Scope{} = scope, %Shift{} = shift) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    employees_on_shift =
      Repo.aggregate(
        from(e in Employee,
          where:
            e.company_id == ^company_id and e.shift == ^shift.code and
              e.status == "active"
        ),
        :count
      )

    if employees_on_shift > 0 do
      {:error, {:employees_assigned, employees_on_shift}}
    else
      shift
      |> Ecto.Changeset.change(active: false)
      |> Repo.update()
    end
  end

  @doc """
  Seed the four default shifts for a new company. Called from
  `Payroll.Accounts.create_company/1` so a fresh tenant gets the
  same Kitchen AM / Kitchen PM / Tech / Ops starting point that
  existing companies inherited via the 20260516100000 migration.
  """
  def seed_defaults(company_id) when is_integer(company_id) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    defaults = [
      %{code: "morning", name: "Kitchen AM", emoji: "🌅",
        start_time: "07:00", late_after_time: "07:15", end_time: "15:00", sort_order: 1},
      %{code: "evening", name: "Kitchen PM", emoji: "🌙",
        start_time: "15:00", late_after_time: "15:15", end_time: "23:59", sort_order: 2},
      %{code: "tech", name: "Tech team", emoji: "💻",
        start_time: "09:00", late_after_time: "09:15", end_time: "18:00", sort_order: 3},
      %{code: "ops", name: "Ops team", emoji: "📊",
        start_time: "09:00", late_after_time: "09:15", end_time: "18:00", sort_order: 4}
    ]

    Enum.each(defaults, fn d ->
      attrs = Map.merge(d, %{company_id: company_id, active: true, inserted_at: now, updated_at: now})

      # Idempotent — only insert if a row for this (company, code)
      # doesn't already exist. Lets us re-run this safely without
      # tripping the unique index.
      unless Repo.exists?(
               from s in Shift,
                 where: s.company_id == ^company_id and s.code == ^d.code
             ) do
        %Shift{} |> Shift.changeset(attrs) |> Repo.insert!()
      end
    end)
  end

  defp stringify(%{} = m) do
    m
    |> Enum.map(fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
    |> Enum.reject(fn {k, _} -> k in ["__meta__", "__struct__"] end)
    |> Map.new()
  end
end
