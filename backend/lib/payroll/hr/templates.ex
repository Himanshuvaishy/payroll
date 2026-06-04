defmodule Payroll.HR.Templates do
  @moduledoc """
  CRUD + (basic) merge rendering for HR message templates. The
  controller layer is PayrollWeb.AdminTemplateController; this module
  stays scope-aware so a viewer in company A can never read or mutate
  company B's templates.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.Template

  @doc """
  All templates for the requester's company, ordered by category then
  title for a stable list-page render. Inactive ones included — the
  UI shows them dimmed.
  """
  def list(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    # Order: admin-defined sort_order first (drag-drop on
    # /admin/templates), then team to keep team grouping
    # together, then category, then title. Stable across reloads.
    from(t in Template,
      where: t.company_id == ^company_id,
      order_by: [asc: t.sort_order, asc: t.team, asc: t.category, asc: t.title]
    )
    |> Repo.all()
  end

  @doc """
  Distinct teams in use by this tenant — top-level bucket for the
  two-level filter row on /admin/templates. Same shape as
  list_categories/1: built-in seeds + whatever custom teams admin
  has created, alphabetic.
  """
  def list_teams(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    existing =
      from(t in Template,
        where: t.company_id == ^company_id and not is_nil(t.team) and t.team != "",
        select: t.team,
        distinct: true
      )
      |> Repo.all()

    # Seed defaults so a brand-new tenant sees a useful picker on
    # the very first template they create.
    ["kitchen_team", "tech"]
    |> Kernel.++(existing)
    |> Enum.filter(&is_binary/1)
    |> Enum.map(&String.downcase/1)
    |> Enum.uniq()
    |> Enum.sort()
  end

  @doc """
  Bulk-update sort_order for a list of templates. Accepts
  `[%{"id" => id, "sort_order" => n}, ...]` (strings or atoms ok).
  Scope-guarded — only rows belonging to the caller's company
  are touched, so a malicious payload that includes a template
  from another company is silently dropped.

  Returns `{:ok, count}` where count is how many rows were updated.
  """
  def reorder(%Scope{} = scope, items) when is_list(items) do
    company_id = Scope.company_id(scope)

    Repo.transaction(fn ->
      Enum.reduce(items, 0, fn entry, acc ->
        id =
          case Map.get(entry, "id") || Map.get(entry, :id) do
            v when is_integer(v) -> v
            v when is_binary(v) -> String.to_integer(v)
            _ -> nil
          end

        order =
          case Map.get(entry, "sort_order") || Map.get(entry, :sort_order) do
            v when is_integer(v) -> v
            v when is_binary(v) -> String.to_integer(v)
            _ -> nil
          end

        cond do
          is_nil(id) or is_nil(order) ->
            acc

          true ->
            {count, _} =
              from(t in Template,
                where: t.id == ^id and t.company_id == ^company_id
              )
              |> Repo.update_all(set: [sort_order: order, updated_at: DateTime.utc_now() |> DateTime.truncate(:second)])

            acc + count
        end
      end)
    end)
  end

  def reorder(_, _), do: {:error, :invalid_payload}

  @doc """
  Categories the admin can pick from on the template form. Returns
  the union of:
    * The seven built-in starters (`Payroll.HR.Template.categories/0`)
    * Any distinct category strings already in use by this tenant
      (so a custom "announcement" / "warning" category created last
      week shows up in today's dropdown).

  Result is sorted alphabetically — keeps the dropdown order stable
  across page loads. Built-ins land naturally in this order too:
    candidate · exit · joining · other · outreach · trial · verification
  """
  def list_categories(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    existing =
      from(t in Template,
        where: t.company_id == ^company_id,
        select: t.category,
        distinct: true
      )
      |> Repo.all()

    Template.categories()
    |> Kernel.++(existing)
    |> Enum.filter(&is_binary/1)
    |> Enum.map(&String.downcase/1)
    |> Enum.uniq()
    |> Enum.sort()
  end

  def get!(%Scope{} = scope, id) do
    company_id = Scope.company_id(scope)

    from(t in Template,
      where: t.company_id == ^company_id and t.id == ^id
    )
    |> Repo.one!()
  end

  def get_by_code(%Scope{} = scope, code) when is_binary(code) do
    company_id = Scope.company_id(scope)

    from(t in Template,
      where: t.company_id == ^company_id and t.code == ^code
    )
    |> Repo.one()
  end

  def create(%Scope{} = scope, attrs) do
    %Template{}
    |> Template.changeset(
      attrs
      |> stringify()
      |> Map.put("company_id", Scope.company_id(scope))
    )
    |> Repo.insert()
  end

  def update(%Scope{} = scope, id, attrs) do
    template = get!(scope, id)
    # Don't let an admin in this company move the row to a different
    # company by passing company_id in attrs.
    safe_attrs = attrs |> stringify() |> Map.delete("company_id")

    template
    |> Template.changeset(safe_attrs)
    |> Repo.update()
  end

  def delete(%Scope{} = scope, id) do
    template = get!(scope, id)
    Repo.delete(template)
  end

  @doc """
  Render `body` against a merge map. Replaces `{{path.to.field}}`
  occurrences with stringified values. Unknown placeholders are left
  intact so the admin can spot them in the preview. Case-sensitive on
  the placeholder path.

  Example:
    iex> render("Hi {{employee.name}} — joining {{employee.date_of_joining}}",
    ...>        %{"employee" => %{"name" => "Sagar", "date_of_joining" => "2026-06-02"}})
    "Hi Sagar — joining 2026-06-02"
  """
  def render(body, merge) when is_binary(body) and is_map(merge) do
    Regex.replace(~r/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/, body, fn match, path ->
      case lookup(merge, String.split(path, ".")) do
        nil -> match
        val -> to_string(val)
      end
    end)
  end

  defp lookup(_, []), do: nil

  defp lookup(map, [key]) when is_map(map) do
    Map.get(map, key) || Map.get(map, String.to_atom(key))
  end

  defp lookup(map, [key | rest]) when is_map(map) do
    sub = Map.get(map, key) || Map.get(map, String.to_atom(key))
    if is_map(sub), do: lookup(sub, rest), else: nil
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn {k, v} -> {to_string(k), v} end)
  end

  defp stringify(other), do: other
end
