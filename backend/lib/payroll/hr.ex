defmodule Payroll.HR do
  @moduledoc """
  Employee directory: departments, designations, employees.
  All queries scoped by `Payroll.Scope`.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.{Department, Designation, Employee, ShiftOverride}

  # ----- Departments -----

  def list_departments(%Scope{} = scope) do
    from(d in Department, where: d.company_id == ^Scope.company_id(scope), order_by: d.name)
    |> Repo.all()
  end

  def create_department(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Department{}
    |> Department.changeset(attrs)
    |> Repo.insert()
  end

  def get_department(%Scope{} = scope, id) do
    Repo.get_by(Department, id: id, company_id: Scope.company_id(scope))
  end

  def update_department(%Scope{} = scope, id, attrs) do
    case get_department(scope, id) do
      nil ->
        {:error, :not_found}

      d ->
        # Strip company_id so admins can't cross-tenant move a team.
        d
        |> Department.changeset(Map.delete(stringify(attrs), "company_id"))
        |> Repo.update()
    end
  end

  def delete_department(%Scope{} = scope, id) do
    case get_department(scope, id) do
      nil ->
        {:error, :not_found}

      d ->
        # Nilify the team on every employee currently in it so the
        # delete doesn't cascade or fail on FK violations.
        from(e in Employee, where: e.department_id == ^d.id)
        |> Repo.update_all(set: [department_id: nil])

        Repo.delete(d)
    end
  end

  @doc """
  Employees in a given department. Used by the Teams admin page to
  show the team's members. Active employees first, then resigned.
  """
  def list_employees_in_department(%Scope{} = scope, department_id) do
    from(e in Employee,
      left_join: u in assoc(e, :user),
      where:
        e.company_id == ^Scope.company_id(scope) and e.department_id == ^department_id,
      order_by: [asc: e.status, asc: u.name],
      preload: [:user, :department, :designation]
    )
    |> Repo.all()
  end

  # ----- Designations -----

  def list_designations(%Scope{} = scope) do
    from(d in Designation, where: d.company_id == ^Scope.company_id(scope), order_by: d.title)
    |> Repo.all()
  end

  def create_designation(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Designation{}
    |> Designation.changeset(attrs)
    |> Repo.insert()
  end

  # ----- Employees -----

  def list_employees(%Scope{} = scope) do
    # Sort alphabetically by user name (case-insensitive) so the admin
    # can scan the list naturally. Employees without a linked user (rare)
    # fall back to ordering by employee_code so they don't bunch at top.
    #
    # Kiosk-mode users are EXCLUDED — they're "device" accounts (a phone
    # left at an entrance), not workers. An Employee row may still exist
    # for them (auto-created by the OTP signup flow when the device
    # logged in), but the kiosk grid + admin employees page shouldn't
    # show the device tile as a tappable employee. Filter by users.kiosk_mode
    # rather than by Employee fields because the flag lives on the user.
    from(e in Employee,
      left_join: u in assoc(e, :user),
      where:
        e.company_id == ^Scope.company_id(scope) and
          (is_nil(u.id) or u.kiosk_mode == false),
      preload: [:user, :department, :designation, :manager],
      order_by: [
        asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
      ]
    )
    |> Repo.all()
  end

  def get_employee!(%Scope{} = scope, id) do
    from(e in Employee,
      where: e.company_id == ^Scope.company_id(scope) and e.id == ^id,
      preload: [:user, :department, :designation, :manager]
    )
    |> Repo.one!()
  end

  def get_employee_for_user(%Scope{} = scope, user_id) do
    from(e in Employee,
      where: e.company_id == ^Scope.company_id(scope) and e.user_id == ^user_id,
      preload: [:user, :department, :designation, :manager]
    )
    |> Repo.one()
  end

  @doc """
  Ensures the given user has an employee record at this company. If they
  don't (e.g. a plain employee who logged in before HR created their row),
  one is auto-provisioned with code EMP-{user_id} and today as the
  joining date.

  Management accounts (owner AND admin) are EXEMPT — they manage the
  company but don't earn a salary or check in, so we never auto-create
  an employee row for them (it would wrongly surface in the attendance
  rosters under a default shift). A management user who genuinely also
  works a shift gets an explicit employee record via the admin panel,
  which this returns as-is. Himanshu 2026-06-13 (Arbaz admin account
  was showing up in Kitchen AM).
  """
  def ensure_employee_for_user(%Scope{} = scope, user) do
    case get_employee_for_user(scope, user.id) do
      nil ->
        # Owners + admins aren't on payroll by default — don't auto-create
        # an attendance/employee row for a pure management login.
        if Scope.admin?(scope) do
          {:ok, nil}
        else
          attrs = %{
            "user_id" => user.id,
            "employee_code" => "EMP-#{user.id}",
            "date_of_joining" => Date.utc_today(),
            "status" => "active"
          }

          case create_employee(scope, attrs) do
            {:ok, emp} -> {:ok, Repo.preload(emp, [:user, :department, :designation, :manager])}
            err -> err
          end
        end

      emp ->
        {:ok, emp}
    end
  end

  def create_employee(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Employee{}
    |> Employee.changeset(attrs)
    |> Repo.insert()
  end

  def update_employee(%Scope{} = scope, %Employee{} = emp, attrs) do
    if emp.company_id == Scope.company_id(scope) do
      old_shift = emp.shift

      case emp |> Employee.changeset(stringify(attrs)) |> Repo.update() do
        {:ok, updated} = ok ->
          # If shift changed, the auto-checkout end-time for today
          # is now different. Reset today's auto-close so the cron
          # can re-stamp it. Past dates aren't touched — they keep
          # whatever check_out_at the cron stamped at the time
          # (rewriting history retroactively would be confusing for
          # already-paid payroll periods).
          if old_shift != updated.shift do
            reset_auto_close_for_date(emp.id, operational_today())
          end

          ok

        err ->
          err
      end
    else
      {:error, :forbidden}
    end
  end

  # IST-anchored operational day with the 3 AM cutoff — same definition
  # used in Payroll.Attendance.operational_today/0. Inlined here so HR
  # doesn't reach into Attendance internals.
  defp operational_today do
    utc = DateTime.utc_now()
    ist = DateTime.add(utc, 5 * 3600 + 30 * 60, :second)

    if ist.hour < 3 do
      Date.add(DateTime.to_date(ist), -1)
    else
      DateTime.to_date(ist)
    end
  end

  @doc """
  Soft-delete: marks employee as resigned AND revokes their membership at this
  company so they can't log in to it anymore. The user's account in our system
  stays alive (so they can still access other companies they belong to).
  """
  def deactivate_employee(%Scope{} = scope, %Employee{} = emp) do
    if emp.company_id == Scope.company_id(scope) do
      Repo.transaction(fn ->
        with {:ok, updated_emp} <- emp |> Employee.changeset(%{"status" => "resigned"}) |> Repo.update() do
          # Also revoke the membership if any
          if emp.user_id do
            case Payroll.Accounts.get_membership(emp.company_id, emp.user_id) do
              nil -> :ok
              m -> Payroll.Accounts.revoke_membership(m)
            end
          end

          updated_emp
        else
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
    else
      {:error, :forbidden}
    end
  end

  @doc """
  Reverse `deactivate_employee/2`: marks employee `active` and reactivates membership.
  """
  def reactivate_employee(%Scope{} = scope, %Employee{} = emp) do
    if emp.company_id == Scope.company_id(scope) do
      Repo.transaction(fn ->
        with {:ok, updated_emp} <- emp |> Employee.changeset(%{"status" => "active"}) |> Repo.update() do
          if emp.user_id do
            case Repo.get_by(Payroll.Accounts.Membership,
                   company_id: emp.company_id,
                   user_id: emp.user_id
                 ) do
              nil -> :ok
              m -> Payroll.Accounts.reactivate_membership(m)
            end
          end

          updated_emp
        else
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
    else
      {:error, :forbidden}
    end
  end

  defp stringify(%{__struct__: _} = m), do: Map.from_struct(m) |> stringify()

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end

  # ----- Shift overrides -----

  @doc """
  Effective shift for an employee on a specific date. Returns the
  override's value if a row exists for (employee_id, date); otherwise
  falls back to the employee's permanent `shift`.

  Use this anywhere the answer "what shift is this person on, for
  THIS particular date?" matters — daily roll call, late-cutoff
  resolution, etc. Don't use it when you genuinely want the default
  (e.g. when reading the employee profile).
  """
  def shift_for_date(%Employee{} = emp, %Date{} = date) do
    override =
      Repo.one(
        from o in ShiftOverride,
          where: o.employee_id == ^emp.id and o.date == ^date,
          select: o.shift
      )

    override || emp.shift
  end

  def shift_for_date(employee_id, %Date{} = date) when is_integer(employee_id) do
    Repo.one(
      from o in ShiftOverride,
        where: o.employee_id == ^employee_id and o.date == ^date,
        select: o.shift
    )
  end

  @doc """
  Called from `Payroll.Attendance.check_in/2` at the moment of tap-in.
  Detects whether the employee's current IST clock obviously matches a
  shift OTHER than their permanent one and, if so, upserts a
  `shift_overrides` row for today. Every downstream system reads
  through `shift_for_date/2`, so this single decision cascades:

    * Late cutoff (`late_after_at_check_in` stamp)
    * Auto-checkout cron (end_time + 3h grace)
    * Snapshot SMS dispatch (Kitchen AM/PM column membership)
    * Employee dashboard (effective shift label + cutoff)
    * Admin attendance grid (which shift column they appear under)

  Returns `{:auto_assigned, shift_code}` if a new override was created,
  `{:keep, reason}` otherwise. The `:keep` reasons are diagnostic only —
  caller doesn't branch on them, but tests/logs find them useful.

  Reasons we DON'T auto-assign:

    * `:manual_override_exists` — admin or event-shift assignment
      already set a `shift_overrides` row for today. Manual wins.
    * `:matches_permanent` — detected shift IS the employee's default.
      No override needed.
    * `:no_match` — current time doesn't fit any active shift's window.
      Fall back to permanent (existing behavior).
    * `:no_employee` — employee row missing (shouldn't happen).
  """
  def maybe_auto_assign_shift(%Employee{} = emp, %Date{} = today, now_ist_minutes)
      when is_integer(now_ist_minutes) do
    existing =
      Repo.one(
        from o in ShiftOverride,
          where: o.employee_id == ^emp.id and o.date == ^today,
          limit: 1
      )

    case existing do
      %ShiftOverride{} ->
        {:keep, :manual_override_exists}

      nil ->
        # Pass emp.shift so detection only considers shifts in the same
        # team (kitchen↔kitchen, tech alone, ops alone). Prevents the
        # cross-team bug where a kitchen-evening employee tapping mid-
        # morning got auto-moved to Tech because Tech's start was the
        # nearest in raw minute distance. See @kitchen_codes in
        # Payroll.Shifts.
        case Payroll.Shifts.detect_best_fit_for_now(
               emp.company_id,
               today,
               now_ist_minutes,
               emp.shift
             ) do
          nil ->
            {:keep, :no_match}

          code when code == emp.shift ->
            {:keep, :matches_permanent}

          code ->
            # on_conflict :nothing protects against the rare race where
            # an admin creates the override in a parallel request between
            # our nil-check and this insert. The conflict_target matches
            # the (employee_id, date) unique index from migration
            # 20260515090000_add_shift_overrides.
            now = DateTime.utc_now() |> DateTime.truncate(:second)

            Repo.insert_all(
              ShiftOverride,
              [
                %{
                  employee_id: emp.id,
                  date: today,
                  shift: code,
                  inserted_at: now,
                  updated_at: now
                }
              ],
              on_conflict: :nothing,
              conflict_target: [:employee_id, :date]
            )

            {:auto_assigned, code}
        end
    end
  end

  def maybe_auto_assign_shift(_, _, _), do: {:keep, :no_employee}

  @doc """
  Bulk fetch overrides for a date. Returns a `%{employee_id => shift}`
  map — useful in daily_roll_call where we want one query for the
  whole company instead of N+1.
  """
  def shift_overrides_for_date(company_id, %Date{} = date) do
    from(o in ShiftOverride,
      join: e in Employee,
      on: e.id == o.employee_id,
      where: e.company_id == ^company_id and o.date == ^date,
      select: {o.employee_id, o.shift}
    )
    |> Repo.all()
    |> Map.new()
  end

  @doc """
  Bulk fetch a single employee's overrides across a date range.
  Returns `%{date => shift}`. Use in places that walk historical
  attendance/late-mark logs and need to apply the correct
  effective-shift cutoff per-day — e.g. late_marks_since_joining,
  attendance_export, attendance_summary_per_employee.
  """
  def shift_overrides_for_employee_range(employee_id, %Date{} = from, %Date{} = to) do
    from(o in ShiftOverride,
      where: o.employee_id == ^employee_id and o.date >= ^from and o.date <= ^to,
      select: {o.date, o.shift}
    )
    |> Repo.all()
    |> Map.new()
  end

  @doc """
  Create or replace an override. Idempotent: if an override already
  exists for (employee, date), its shift is updated in place.

  Setting `shift` to the employee's default doesn't auto-delete the
  row — call `clear_shift_override/2` for that. We keep the row so
  the admin can see "I deliberately set this back" vs "no override
  was ever made", which matters when auditing later.
  """
  def set_shift_override(%Scope{} = scope, %Employee{} = emp, %Date{} = date, shift)
      when is_binary(shift) do
    unless Scope.admin?(scope), do: raise("admin_only")

    existing =
      Repo.one(
        from o in ShiftOverride,
          where: o.employee_id == ^emp.id and o.date == ^date
      )

    cs =
      ShiftOverride.changeset(
        existing || %ShiftOverride{},
        %{employee_id: emp.id, date: date, shift: shift}
      )

    result =
      case existing do
        nil -> Repo.insert(cs)
        _ -> Repo.update(cs)
      end

    # Cascade: the new shift's end-time may differ from what an
    # earlier auto-checkout stamped. Wipe any auto-closed check-out
    # for (employee, date) so the next AutoCheckout pass re-stamps
    # using the correct shift. Manual check-outs are preserved
    # (we only touch rows with an `[auto-closed:` note marker).
    with {:ok, _} <- result do
      reset_auto_close_for_date(emp.id, date)
    end

    result
  end

  def clear_shift_override(%Scope{} = scope, %Employee{} = emp, %Date{} = date) do
    unless Scope.admin?(scope), do: raise("admin_only")

    {n, _} =
      from(o in ShiftOverride,
        where: o.employee_id == ^emp.id and o.date == ^date
      )
      |> Repo.delete_all()

    # Falling back to the employee's default shift may also
    # invalidate an earlier auto-close stamped against the override.
    reset_auto_close_for_date(emp.id, date)

    {:ok, n}
  end

  # Re-runnable hook used after any shift-change to a (employee, date)
  # combo. Finds the attendance_log for that date+employee (if any),
  # and if its check_out_at was set by AutoCheckout (note contains
  # the `[auto-closed:` marker), clears check_out_at so the next
  # AutoCheckout tick can re-close with the new shift's end_time.
  #
  # No-ops on:
  #   * dates with no log (future overrides, half-day off, etc.)
  #   * logs whose check-out was manual (no auto-closed marker)
  #   * logs already with nil check_out_at
  defp reset_auto_close_for_date(employee_id, %Date{} = date) do
    logs =
      Repo.all(
        from a in Payroll.Attendance.AttendanceLog,
          where:
            a.employee_id == ^employee_id and a.work_date == ^date and
              not is_nil(a.check_out_at)
      )

    stamp =
      DateTime.utc_now()
      |> DateTime.truncate(:second)
      |> DateTime.to_iso8601()

    Enum.each(logs, fn log ->
      if is_binary(log.note) and String.contains?(log.note, "[auto-closed:") do
        existing_note = log.note || ""
        sep = if existing_note == "", do: "", else: "\n"
        new_note = existing_note <> sep <> "[shift change · auto-close reset · #{stamp}]"

        log
        |> Ecto.Changeset.change(check_out_at: nil, note: new_note)
        |> Repo.update()
      end
    end)

    :ok
  end
end
