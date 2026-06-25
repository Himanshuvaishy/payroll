defmodule PayrollWeb.EmployeeController do
  use PayrollWeb, :controller

  import Ecto.Query, only: [from: 2]

  alias Payroll.{Accounts, HR, Repo, Scope}
  alias Payroll.HR.ShiftOverride

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    # viewer? — owner/admin/hr can list employees. HR access added
    # 2026-05-26 so Om can see the team roster (read-only; the
    # create/update/delete actions below still require admin?).
    # kiosk_mode users also get read access — they're dedicated
    # device accounts that need to render the employee picker on
    # the /kiosk-mode page. See users.kiosk_mode column +
    # PayrollWeb.AttendanceController.can_team_checkin?/1.
    can_view = Scope.viewer?(scope) or (scope.user && Map.get(scope.user, :kiosk_mode) == true)

    if not can_view do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      employees = HR.list_employees(scope)

      is_kiosk = scope.user && Map.get(scope.user, :kiosk_mode) == true

      # Kiosk devices are entrance phones — each one belongs to a
      # specific entrance and should only show the team that uses
      # that entrance. The kitchen entrance phone (+91-7355059591)
      # is the only kiosk for now, so we hardcode kitchen-only
      # (morning + evening shifts) below. Tech / ops staff have
      # their own phones and don't need to mark attendance from
      # the kitchen entrance phone — including them would also
      # make the grid harder to scan when the kitchen team is the
      # one waiting in line. If we later add a tech-entrance phone
      # or ops-entrance phone, swap this for a per-user
      # `kiosk_team` column on users.
      #
      # IMPORTANT: when the requester is a kiosk, we substitute each
      # employee's `shift` with the EFFECTIVE shift for today
      # (shift_overrides table takes precedence over the permanent
      # employees.shift column). Repro from 2026-06-02: mam moved
      # Nandani from morning → evening for today only, but the kiosk
      # still rendered her in the ☀️ MORNING section because the
      # employees.shift column was unchanged. Without this swap, the
      # team-leader can't tell who's actually expected on each shift
      # today. The swap is read-only (no DB write).
      filtered =
        if is_kiosk do
          override_map = today_shift_overrides_for_company(Scope.company_id(scope))

          employees
          |> Enum.map(fn e ->
            case Map.get(override_map, e.id) do
              nil -> e
              shift -> %{e | shift: shift}
            end
          end)
          |> Enum.filter(fn e -> e.shift in ["morning", "evening"] end)
        else
          employees
        end

      json(conn, %{data: Enum.map(filtered, &render_employee/1)})
    end
  end

  # Returns a %{employee_id => shift_code} map of today's manual
  # shift overrides for everyone in this company. One DB hit, used
  # to render the kiosk roster with the effective shift instead of
  # the permanent one. operational_today_ist/0 matches the rest of
  # the codebase's 3 AM IST day-cutoff so a 2 AM kitchen-closing
  # check-out still sees yesterday's overrides.
  defp today_shift_overrides_for_company(company_id) do
    today = operational_today_ist()

    Repo.all(
      from o in ShiftOverride,
        join: e in Payroll.HR.Employee,
        on: o.employee_id == e.id,
        where: e.company_id == ^company_id and o.date == ^today,
        select: {o.employee_id, o.shift}
    )
    |> Map.new()
  end

  defp operational_today_ist do
    utc = DateTime.utc_now()
    ist = DateTime.add(utc, 5 * 3600 + 30 * 60, :second)

    if ist.hour < 3 do
      Date.add(DateTime.to_date(ist), -1)
    else
      DateTime.to_date(ist)
    end
  end

  @doc """
  ATS hiring history tile (Phase 5). Returns the candidate's journey
  through the ATS — applications they submitted, statuses, interview
  count, joined date — for ANY employee that came through the
  Hire→Onboard bridge.

  Returns `{:data, []}` when the employee has no ATS link (pre-merge
  hires, manual hires) so the frontend can hide the tile cleanly.

  GET /api/v1/employees/:id/hiring-history
  """
  def hiring_history(%{assigns: %{scope: _scope}} = conn, %{"id" => id}) do
    case Integer.parse(to_string(id)) do
      {emp_id, _} ->
        history = Payroll.AtsBridge.hiring_history_for_employee(emp_id) || []
        json(conn, %{data: history})

      _ ->
        conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
    end
  end

  def show(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id}) do
    cond do
      Scope.viewer?(scope) ->
        json(conn, %{data: render_employee(HR.get_employee!(scope, id))})

      true ->
        own = HR.get_employee_for_user(scope, user.id)

        if own && to_string(own.id) == to_string(id) do
          json(conn, %{data: render_employee(own)})
        else
          conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
        end
    end
  end

  @doc """
  Admin-only: rich employee profile bundle for the detail page.
  Returns: employee profile, attendance logs (last 90 days), leave requests
  (full history), monthly stats, manual edits trail.

  GET /api/v1/employees/:id/profile?month=YYYY-MM
  """
  def profile(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id} = params) do
    import Ecto.Query
    alias Payroll.Repo
    alias Payroll.Attendance.{AttendanceLog, LeaveRequest}

    emp = HR.get_employee!(scope, id)

    # Owner/admin/hr see anyone in the company; regular employees
    # only see themselves. HR loosened 2026-05-26 — view-only access.
    if not Scope.viewer?(scope) and emp.user_id != user.id do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else

      # Default to current month, or honour ?month=YYYY-MM
      {month_start, month_end} =
        case params["month"] do
          <<y::binary-size(4), "-", m::binary-size(2)>> ->
            with {yi, _} <- Integer.parse(y),
                 {mi, _} <- Integer.parse(m),
                 {:ok, start} <- Date.new(yi, mi, 1) do
              last = :calendar.last_day_of_the_month(yi, mi)
              {start, Date.new!(yi, mi, last)}
            else
              _ -> default_month_bounds()
            end

          _ ->
            default_month_bounds()
        end

      logs =
        from(l in AttendanceLog,
          where:
            l.employee_id == ^emp.id and l.work_date >= ^month_start and
              l.work_date <= ^month_end,
          order_by: [asc: l.work_date]
        )
        |> Repo.all()

      leaves =
        from(r in LeaveRequest,
          where: r.employee_id == ^emp.id,
          order_by: [desc: r.start_date],
          preload: [:leave_type]
        )
        |> Repo.all()

      # Stats this month
      logs_count = fn status -> Enum.count(logs, &(&1.review_status == status)) end

      leave_days_this_month =
        Enum.reduce(leaves, Decimal.new(0), fn r, acc ->
          if r.status in ["approved", "pending"] and Date.compare(r.start_date, month_start) != :lt and
               Date.compare(r.end_date, month_end) != :gt do
            Decimal.add(acc, r.days || Decimal.new(0))
          else
            acc
          end
        end)

      approved_leave_days_this_month =
        Enum.reduce(leaves, Decimal.new(0), fn r, acc ->
          if r.status == "approved" and Date.compare(r.start_date, month_start) != :lt and
               Date.compare(r.end_date, month_end) != :gt do
            Decimal.add(acc, r.days || Decimal.new(0))
          else
            acc
          end
        end)

      # Trusted "present" for the month — mirrors the dashboard's
      # default-to-worked formula: working days (in month, clamped
      # to today + employee's joining date) minus approved leaves
      # minus admin-marked absences. Gap days count as worked. The
      # raw count of attendance_log rows is preserved as
      # `present_checked_in` for transparency.
      today_for_stats = Date.utc_today()
      effective_start =
        cond do
          is_nil(emp.date_of_joining) -> month_start
          Date.compare(emp.date_of_joining, month_start) == :gt -> emp.date_of_joining
          true -> month_start
        end

      effective_end =
        if Date.compare(today_for_stats, month_end) == :lt,
          do: today_for_stats,
          else: month_end

      month_holidays =
        if Date.compare(effective_start, effective_end) == :gt do
          MapSet.new()
        else
          from(h in Payroll.Attendance.Holiday,
            where:
              h.company_id == ^Scope.company_id(scope) and
                h.date >= ^effective_start and h.date <= ^effective_end,
            select: h.date
          )
          |> Repo.all()
          |> MapSet.new()
        end

      weekly_off = Payroll.Accounts.Company.weekly_off_set(scope.company)

      working_days_this_month =
        if Date.compare(effective_start, effective_end) == :gt do
          0
        else
          Date.range(effective_start, effective_end)
          |> Enum.count(fn d ->
            not MapSet.member?(weekly_off, Date.day_of_week(d)) and
              not MapSet.member?(month_holidays, d)
          end)
        end

      # Dates covered by an approved leave within [month_start, month_end].
      # Used to suppress an admin-marked absent that's ALSO covered by
      # an approved leave — the leave wins (the day is a Day Off, not
      # an Absent). Without this, the dashboard double-deducts:
      # working_days (5) − leaves (1) − absent (1) = 3 instead of 4,
      # AND the same day surfaces under both the "Absent" and
      # "Days off" tiles. Repro: Himanshu 2026-06-05 (admin marked
      # absent + Other-leave approved for the same day).
      approved_leave_dates_this_month =
        Enum.flat_map(leaves, fn r ->
          if r.status == "approved" do
            lo =
              if Date.compare(r.start_date, month_start) == :lt,
                do: month_start,
                else: r.start_date

            hi =
              if Date.compare(r.end_date, month_end) == :gt,
                do: month_end,
                else: r.end_date

            if Date.compare(lo, hi) != :gt,
              do: Date.range(lo, hi) |> Enum.to_list(),
              else: []
          else
            []
          end
        end)
        |> MapSet.new()

      absent_this_month =
        Enum.count(logs, fn l ->
          l.review_status == "absent" and
            not MapSet.member?(approved_leave_dates_this_month, l.work_date)
        end)

      leaves_int_this_month =
        approved_leave_days_this_month
        |> Decimal.round()
        |> Decimal.to_integer()

      trusted_present_this_month =
        max(0, working_days_this_month - leaves_int_this_month - absent_this_month)

      present_checked_in_this_month = logs_count.("approved")

      # Lifetime stats — across the employee's entire history.
      #
      # Days worked uses the *trusted* count from Dashboard.since_joining:
      # working_days minus approved leaves minus admin-marked absences.
      # Gap days default to worked. This matches what the employee
      # sees on their own dashboard — admin's "Lifetime summary" was
      # showing the raw check-in count (e.g. 3) which read as "this
      # person barely shows up" even when they'd worked every day
      # without using the app.
      since_joining_stats =
        Payroll.Dashboard.since_joining(scope, emp, Date.utc_today())

      total_days_worked = since_joining_stats.days_worked
      working_days_since_joining = since_joining_stats.working_days
      days_checked_in = since_joining_stats.days_checked_in
      total_days_absent_since_joining = since_joining_stats.days_absent

      total_half_days =
        from(a in AttendanceLog,
          where: a.employee_id == ^emp.id and a.review_status == "half_day",
          select: count(a.id)
        )
        |> Repo.one()

      # Late detection — match the dashboard's logic. A log is "late" when
      # Late check-ins for the Lifetime tile + "ALL LATE CHECK-INS"
      # list. Excludes auto-marked absent rows: those have a synthetic
      # check_in_at of 04:00 UTC (09:30 IST) that the late?/2 predicate
      # would otherwise flag as "late" even though no real check-in
      # happened. A real late check-in always carries an employee-
      # supplied late_reason that doesn't start with "Auto-marked".
      all_logs =
        from(a in AttendanceLog,
          where:
            a.employee_id == ^emp.id and
              not is_nil(a.late_reason) and a.late_reason != "" and
              not like(a.late_reason, "Auto-marked%"),
          order_by: [desc: a.work_date],
          select: %{
            id: a.id,
            work_date: a.work_date,
            check_in_at: a.check_in_at,
            late_reason: a.late_reason,
            # Frozen-at-check-in late cutoff — line 290 below reads
            # this to evaluate whether the log was actually late
            # against the rule in effect when the check-in happened
            # (so later edits to the Shifts table don't retroactively
            # mark old rows late/on-time). Missing this in the select
            # caused KeyError 500s on /employees/:id/profile for any
            # employee with a late_reason on record.
            late_after_at_check_in: a.late_after_at_check_in
          }
        )
        |> Repo.all()

      # Per-day late-cutoff resolution: each log is judged against
      # the cutoff for ITS work_date's effective shift. Without
      # this, an employee moved morning→evening recently would have
      # their entire pre-move history re-evaluated against evening's
      # 3:15 PM cutoff and look "not late" for normal morning lates.
      overrides_for_range =
        if emp.date_of_joining,
          do:
            Payroll.HR.shift_overrides_for_employee_range(
              emp.id,
              emp.date_of_joining,
              Date.utc_today()
            ),
          else: %{}

      resolve_late_after = fn shift_code ->
        case scope.company &&
               Payroll.Shifts.get_active_shift(scope.company.id, shift_code) do
          %Payroll.Shifts.Shift{late_after_time: t} when is_binary(t) and t != "" ->
            t

          _ ->
            case shift_code do
              "evening" -> (scope.company && scope.company.evening_late_after_time) || "15:15"
              "tech" -> (scope.company && scope.company.tech_late_after_time) || "09:15"
              "ops" -> (scope.company && scope.company.ops_late_after_time) || "09:15"
              _ -> (scope.company && scope.company.morning_late_after_time) || "07:15"
            end
        end
      end

      # Memoise per-shift-code so we don't hit the Shifts table once
      # per historical log when the employee was on the same shift
      # most days.
      {late_logs, _cache} =
        Enum.reduce(all_logs, {[], %{}}, fn l, {acc, cache} ->
          effective_shift = Map.get(overrides_for_range, l.work_date, emp.shift)

          {la, cache} =
            case Map.get(cache, effective_shift) do
              nil ->
                v = resolve_late_after.(effective_shift)
                {v, Map.put(cache, effective_shift, v)}

              v ->
                {v, cache}
            end

          # Use the cutoff frozen on the log at check-in so future
          # shifts-table edits can't retroactively re-evaluate this row.
          cutoff = l.late_after_at_check_in || la

          if Payroll.Dashboard.late?(l.check_in_at, cutoff) do
            {[l | acc], cache}
          else
            {acc, cache}
          end
        end)

      late_logs = Enum.reverse(late_logs)

      total_late_days = length(late_logs)

      late_reasons =
        late_logs
        |> Enum.take(50)
        |> Enum.map(fn l ->
          %{date: l.work_date, reason: l.late_reason, check_in_at: l.check_in_at}
        end)

      # Admin-marked absences — backs the "Absent" tile + "ALL ABSENCE
      # RECORDS" expandable panel (added 2026-06-03 alongside the
      # parallel Late + Leaves tiles). Excludes cron-generated
      # "Auto-marked:" rows since those are no-show synthetic absences
      # the admin never explicitly took action on; they're still
      # counted in days_absent for the tile NUMBER (so the totals
      # align with since_joining) but the detail list shows ONLY rows
      # an admin clicked Absent on.
      absence_records =
        from(a in AttendanceLog,
          where:
            a.employee_id == ^emp.id and a.review_status == "absent" and
              (is_nil(a.late_reason) or not like(a.late_reason, "Auto-marked%")),
          order_by: [desc: a.work_date],
          limit: 50,
          select: %{
            date: a.work_date,
            reason: a.late_reason,
            note: a.note,
            inserted_at: a.inserted_at
          }
        )
        |> Repo.all()

      # "Leaves taken" tile + "ALL LEAVE RECORDS" detail panel.
      # Excludes only cron-generated "Auto-marked" rows (no-show
      # absences). Admin-marked absences DO count as leaves taken —
      # user confirmed 2026-05-18 that when admin marks someone
      # absent it should deduct from leave.
      real_leaves =
        Enum.filter(leaves, fn r ->
          reason = r.reason
          cond do
            is_nil(reason) -> true
            String.starts_with?(reason, "Auto-marked") -> false
            true -> true
          end
        end)

      # Clamp each approved leave to the [joining .. today] window so
      # the tile stays in lock-step with days_worked from since_joining:
      # both compute "leave days that have already happened" — a leave
      # spanning into the future is only counted for the past+today
      # portion. Without this the lifetime tile would read
      # "X / Y worked · Z leaves" with X + Z > Y (the future leave
      # day inflated leaves but not the working_days denominator).
      # See dashboard.ex `since_joining/3` for the matching logic.
      today_for_lifetime = Date.utc_today()
      joining_for_lifetime = emp.date_of_joining

      total_leaves_taken =
        if is_nil(joining_for_lifetime) do
          Decimal.new(0)
        else
          Enum.reduce(real_leaves, Decimal.new(0), fn r, acc ->
            if r.status != "approved" do
              acc
            else
              s = r.start_date
              e = r.end_date

              ov_start =
                if Date.compare(s, joining_for_lifetime) == :lt,
                  do: joining_for_lifetime,
                  else: s

              ov_end =
                if Date.compare(e, today_for_lifetime) == :gt,
                  do: today_for_lifetime,
                  else: e

              cond do
                Date.compare(ov_start, ov_end) == :gt ->
                  acc

                true ->
                  # Use WORKING-day units on both sides of the
                  # proportion — calendar units mismatched r.days
                  # (which is already working-day count) and produced
                  # fractional totals for in-progress leaves that
                  # spanned a Sunday. Mirrors the same fix in
                  # dashboard.ex since_joining/3 so the two surfaces
                  # always agree on "leaves taken so far".
                  total_working =
                    Payroll.Attendance.working_days_between(emp.company_id, s, e)

                  overlap_working =
                    Payroll.Attendance.working_days_between(
                      emp.company_id,
                      ov_start,
                      ov_end
                    )

                  cond do
                    Decimal.compare(total_working, Decimal.new(0)) == :eq ->
                      acc

                    Decimal.compare(overlap_working, Decimal.new(0)) == :eq ->
                      acc

                    true ->
                      full_days =
                        case r.days do
                          %Decimal{} = d -> d
                          n when is_integer(n) -> Decimal.new(n)
                          n when is_float(n) -> Decimal.from_float(n)
                          n when is_binary(n) -> Decimal.new(n)
                          _ -> Decimal.new(0)
                        end

                      fraction = Decimal.div(overlap_working, total_working)
                      Decimal.add(acc, Decimal.mult(full_days, fraction))
                  end
              end
            end
          end)
        end

      # OVERRIDE: use the shared de-dup leave count so the employee profile
      # matches the attendance report exactly (overlapping leaves no longer
      # double-count; Manav 14.5 -> 12.5). The per-leave sum above is kept
      # only so `real_leaves` stays referenced. Per Himanshu 2026-06-25.
      total_leaves_taken =
        Payroll.Attendance.employee_leave_days(
          emp.company_id,
          emp.id,
          joining_for_lifetime || ~D[2000-01-01],
          today_for_lifetime
        )

      json(conn, %{
        data: %{
          employee: render_employee(emp),
          month: %{start: month_start, end: month_end},
          stats: %{
            # Trusted "Present" — working days in the month so far
            # minus filed leaves minus admin-marked absences. Gap
            # days count as worked, same rule as the lifetime tile.
            present: trusted_present_this_month,
            # Raw count of attendance_log rows with status=approved,
            # kept so admin views can spot under-using teams.
            present_checked_in: present_checked_in_this_month,
            working_days: working_days_this_month,
            half_day: logs_count.("half_day"),
            # Leave-aware: a day with an approved leave is shown under
            # Days off, NOT Absent, even if an admin marked it absent.
            # See the absent_this_month derivation above.
            absent: absent_this_month,
            pending_review: logs_count.("pending"),
            leave_days: leave_days_this_month
          },
          lifetime: %{
            date_of_joining: emp.date_of_joining,
            # Trusted count (working_days − leaves − admin-absent).
            total_days_worked: total_days_worked,
            # Denominator + breakdown so the UI can render "15 / 17"
            # and explain the math in a subtitle.
            working_days_since_joining: working_days_since_joining,
            days_checked_in: days_checked_in,
            total_days_absent: total_days_absent_since_joining,
            total_half_days: total_half_days,
            total_leaves_taken: total_leaves_taken,
            total_late_days: total_late_days,
            late_reasons: late_reasons,
            absences: absence_records
          },
          attendance: Enum.map(logs, &render_log/1),
          # Send only real leaves so the ALL LEAVE RECORDS panel stops
          # listing forced-absence rows alongside voluntary leaves.
          leaves: Enum.map(real_leaves, &render_leave/1)
        }
      })
    end
  end

  defp default_month_bounds do
    today = Date.utc_today()
    start = Date.new!(today.year, today.month, 1)
    last = :calendar.last_day_of_the_month(today.year, today.month)
    {start, Date.new!(today.year, today.month, last)}
  end

  defp render_log(l) do
    %{
      id: l.id,
      work_date: l.work_date,
      check_in_at: l.check_in_at,
      check_out_at: l.check_out_at,
      review_status: l.review_status,
      late_reason: l.late_reason,
      review_note: l.review_note,
      check_in_selfie_url: l.check_in_selfie_path,
      latitude: l.check_in_latitude,
      longitude: l.check_in_longitude
    }
  end

  defp render_leave(r) do
    %{
      id: r.id,
      start_date: r.start_date,
      end_date: r.end_date,
      days: r.days,
      lop_days: r.lop_days,
      status: r.status,
      reason: r.reason,
      leave_type: r.leave_type && %{id: r.leave_type.id, name: r.leave_type.name, code: r.leave_type.code}
    }
  end

  def me(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "no_employee_record"})

      emp ->
        json(conn, %{data: render_employee(emp)})
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    # HR (viewer? but not admin?) can add employees manually — gated on
    # viewer? like the doc-upload / tool-access endpoints. Safe: this path
    # never sets salary and always creates an "employee"-role membership
    # (see find_or_create_membership below), so HR can't escalate. Om 2026-06-24.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      result =
        Repo.transaction(fn ->
          email = presence(params["email"])
          phone = presence(params["phone"])

          # Reuse an existing user when the email OR phone matches —
          # they're an existing person joining this company too.
          # Otherwise create a fresh account. register_user_by_admin
          # allows BOTH email and phone to be absent: display-only
          # accounts for kitchen staff without their own phone — they
          # mark attendance on the shared kiosk and can't receive an
          # invite link. Himanshu 2026-06-11.
          user_result =
            case (email && Accounts.get_user_by_email(email)) ||
                   (phone && Accounts.get_user_by_phone(phone)) do
              nil ->
                Accounts.register_user_by_admin(%{
                  "email" => email,
                  "name" => params["name"],
                  "phone" => phone,
                  "password" => params["password"] || random_password()
                })

              existing_user ->
                {:ok, existing_user}
            end

          emp_attrs =
            %{
              "user_id" => nil,
              # Auto-suggest the next TSH-NNN when the form leaves the
              # code blank — same generator the ATS Mark-as-Joined
              # dialog previews.
              "employee_code" =>
                presence(params["employee_code"]) ||
                  Payroll.AtsBridge.preview_next_employee_code(),
              "date_of_joining" => params["date_of_joining"],
              "date_of_birth" => params["date_of_birth"],
              "gender" => params["gender"],
              "pan" => params["pan"],
              "department_id" => params["department_id"],
              "designation_id" => params["designation_id"],
              "manager_id" => params["manager_id"],
              # Shift matters for the kiosk roster + snapshots/auto-absent.
              "shift" => params["shift"]
            }
            # Free-text "Kitchen" / "Commis Chef" from the manual-add
            # form resolve to find-or-create rows, same as the edit path.
            |> maybe_resolve_department(params["department_name"], scope)
            |> maybe_resolve_designation(params["designation_title"], scope)

          with {:ok, user} <- user_result,
               :ok <- ensure_not_already_employee(scope, user.id),
               {:ok, _m} <- find_or_create_membership(scope.company.id, user.id, "employee"),
               {:ok, emp} <-
                 HR.create_employee(scope, Map.put(emp_attrs, "user_id", user.id)) do
            emp
          else
            {:error, :already_employed} ->
              Repo.rollback(:already_employed_at_this_company)

            {:error, cs} ->
              Repo.rollback(cs)
          end
        end)

      case result do
        {:ok, emp} ->
          conn
          |> put_status(:created)
          |> json(%{data: render_employee(Repo.preload(emp, [:user, :department, :designation]))})

        {:error, :already_employed_at_this_company} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: "This person is already an employee at your company."})

        {:error, cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  defp ensure_not_already_employee(scope, user_id) do
    case Payroll.HR.get_employee_for_user(scope, user_id) do
      nil -> :ok
      _existing -> {:error, :already_employed}
    end
  end

  defp find_or_create_membership(company_id, user_id, role) do
    case Accounts.get_membership(company_id, user_id) do
      nil ->
        Accounts.add_membership(company_id, user_id, role)

      %{active: false} = m ->
        Accounts.reactivate_membership(m)

      existing ->
        {:ok, existing}
    end
  end

  def update(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      emp = HR.get_employee!(scope, id)

      # Resolve free-text department/designation names into ids by
      # finding-or-creating rows in the company scope. This lets the admin
      # type "Kitchen" / "Chef" without first creating department/designation
      # records via a separate UI.
      attrs =
        params
        |> Map.take([
          "employee_code",
          "date_of_joining",
          "date_of_birth",
          "gender",
          "pan",
          "department_id",
          "designation_id",
          "manager_id",
          "status",
          # Admin can change an employee's shift inline from the Daily
          # Attendance page — used when someone occasionally swaps from
          # the morning kitchen team to the evening one.
          "shift",
          # Emergency contact + probation fields added 2026-05-19. Admin
          # can edit these inline from /admin/employees/:id. Employees
          # can self-update emergency contact only (probation is admin-only)
          # via the /employees/me/update endpoint if/when exposed.
          "emergency_contact_name",
          "emergency_contact_phone",
          "emergency_contact_relation",
          "probation_end_date",
          # Per-employee opt-out list for required documents — admin
          # ticks "Not required for this employee" on a row of the
          # verification-documents table and the kind lands in this
          # array. See excluded_doc_kinds in HR.Employee.
          "excluded_doc_kinds",
          # Full state of the Exit Process checklist (only shown on
          # the admin profile of ex-employees). Frontend PATCHes the
          # whole map on every change — we store it as-is. Default
          # template lives in the frontend; empty %{} means "show
          # the template, nothing's been ticked yet".
          "exit_checklist"
        ])
        |> maybe_resolve_department(params["department_name"], scope)
        |> maybe_resolve_designation(params["designation_title"], scope)

      # Also allow updating the linked user's name/email/phone if provided
      user_attrs = Map.take(params, ["name", "email", "phone"])

      Repo.transaction(fn ->
        if map_size(user_attrs) > 0 and emp.user do
          # Use the permissive admin changeset so we can update a single
          # field at a time (e.g. just name) for display-only users that
          # have no email/phone yet.
          {:ok, _} =
            emp.user
            |> Payroll.Accounts.User.admin_edit_changeset(user_attrs)
            |> Repo.update()
        end

        case HR.update_employee(scope, emp, attrs) do
          {:ok, updated} -> Repo.preload(updated, [:user, :department, :designation, :manager], force: true)
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
      |> case do
        {:ok, emp} -> json(conn, %{data: render_employee(emp)})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  # PUT /employees/:id/tool-access — surgical endpoint for flipping the
  # per-employee feature toggles (Amigo PayRoll / Task Manager / Recipe
  # Calculator). Gated on viewer?/1 (admin OR hr) so Om can update access
  # across kitchen + tech + admin teams without unlocking the rest of the
  # employee record. Divya 2026-06-10.
  @tool_access_keys ~w(amigo_payroll task_manager recipe_calculator operations_whatsapp_group)

  def update_tool_access(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      emp = HR.get_employee!(scope, id)

      raw =
        case params["tool_access"] do
          %{} = m -> m
          _ -> %{}
        end

      # Whitelist keys + coerce to bool. Anything else is dropped silently
      # so a malformed body can't write garbage into the jsonb column.
      next_access =
        Enum.reduce(@tool_access_keys, %{}, fn key, acc ->
          case Map.get(raw, key) do
            v when is_boolean(v) -> Map.put(acc, key, v)
            "true" -> Map.put(acc, key, true)
            "false" -> Map.put(acc, key, false)
            _ -> Map.put(acc, key, Map.get(emp.tool_access || %{}, key, false))
          end
        end)

      case HR.update_employee(scope, emp, %{"tool_access" => next_access}) do
        {:ok, updated} ->
          updated = Repo.preload(updated, [:user, :department, :designation, :manager], force: true)
          json(conn, %{data: render_employee(updated)})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  # Find-or-create a Department by name within the company; merge its id
  # into `attrs`. Empty / nil name clears the assignment (sets to nil).
  defp maybe_resolve_department(attrs, nil, _scope), do: attrs

  defp maybe_resolve_department(attrs, raw_name, scope) do
    name = raw_name |> to_string() |> String.trim()
    company_id = Scope.company_id(scope)

    cond do
      name == "" ->
        Map.put(attrs, "department_id", nil)

      true ->
        dept =
          Repo.get_by(Payroll.HR.Department, company_id: company_id, name: name) ||
            (
              {:ok, d} =
                %Payroll.HR.Department{}
                |> Payroll.HR.Department.changeset(%{
                  name: name,
                  company_id: company_id
                })
                |> Repo.insert()

              d
            )

        Map.put(attrs, "department_id", dept.id)
    end
  end

  defp maybe_resolve_designation(attrs, nil, _scope), do: attrs

  defp maybe_resolve_designation(attrs, raw_title, scope) do
    title = raw_title |> to_string() |> String.trim()
    company_id = Scope.company_id(scope)

    cond do
      title == "" ->
        Map.put(attrs, "designation_id", nil)

      true ->
        des =
          Repo.get_by(Payroll.HR.Designation, company_id: company_id, title: title) ||
            (
              {:ok, d} =
                %Payroll.HR.Designation{}
                |> Payroll.HR.Designation.changeset(%{
                  title: title,
                  company_id: company_id
                })
                |> Repo.insert()

              d
            )

        Map.put(attrs, "designation_id", des.id)
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      emp = HR.get_employee!(scope, id)

      case HR.deactivate_employee(scope, emp) do
        {:ok, _} -> json(conn, %{ok: true, status: "resigned"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_deactivate"})
      end
    end
  end

  def reactivate(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      emp = HR.get_employee!(scope, id)

      case HR.reactivate_employee(scope, emp) do
        {:ok, _} -> json(conn, %{ok: true, status: "active"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_reactivate"})
      end
    end
  end

  defp random_password, do: :crypto.strong_rand_bytes(12) |> Base.url_encode64(padding: false)

  defp presence(nil), do: nil
  defp presence(s) when is_binary(s), do: if(String.trim(s) == "", do: nil, else: String.trim(s))
  defp presence(other), do: other

  defp render_employee(e) do
    %{
      id: e.id,
      employee_code: e.employee_code,
      date_of_joining: e.date_of_joining,
      status: e.status,
      shift: e.shift,
      pan: e.pan,
      # HR fields added 2026-05-19 — emergency contact + probation
      # tracking. All four nullable; UI shows "Not set" when null and
      # exposes an edit affordance to admin (and self for emergency
      # contact). Probation_end_date drives the "X days remaining"
      # badge on the admin employee profile header.
      emergency_contact_name: e.emergency_contact_name,
      emergency_contact_phone: e.emergency_contact_phone,
      emergency_contact_relation: e.emergency_contact_relation,
      probation_end_date: e.probation_end_date,
      # Doc kinds the admin marked "Not required for this employee"
      # (e.g. a fresher exempt from salary slips). Used by the
      # Documents table on /admin/employees/[id] to hide rows + keep
      # the Submitted / Required counter accurate.
      excluded_doc_kinds: e.excluded_doc_kinds || [],
      # Exit Process checklist state (only shown on /admin/employees/[id]
      # for ex-employees, status != "active"). %{} means "use the
      # default SOP-01 template from the frontend, nothing saved yet".
      exit_checklist: e.exit_checklist || %{},
      # Per-employee tool toggles (Amigo PayRoll / Task Manager / Recipe
      # Calculator). %{} means no tool enabled yet. Surfaced on the
      # admin employee detail page so HR can flip each toggle as the
      # employee gets onboarded onto the relevant tool. Section is only
      # rendered for kitchen-dept non-Kitchen-Support staff (frontend
      # gates the visibility).
      tool_access: e.tool_access || %{},
      user:
        if(Ecto.assoc_loaded?(e.user) and e.user,
          do: %{
            id: e.user.id,
            name: e.user.name,
            email: e.user.email,
            phone: e.user.phone,
            # Surfaced so the admin Employees table can show each
            # person's avatar next to their name (initials fallback
            # when null). Matches the field the /me endpoint returns.
            avatar_url: e.user.avatar_path
          }
        ),
      department:
        if(Ecto.assoc_loaded?(e.department) and e.department,
          do: %{id: e.department.id, name: e.department.name}
        ),
      designation:
        if(Ecto.assoc_loaded?(e.designation) and e.designation,
          do: %{id: e.designation.id, title: e.designation.title}
        ),
      manager:
        if(Ecto.assoc_loaded?(e.manager) and e.manager,
          do: %{id: e.manager.id, employee_code: e.manager.employee_code}
        )
    }
  end

  defp changeset_errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end

  @doc """
  Set or replace a one-day shift override.

      POST /api/v1/employees/:id/shift-override
      body: { "date": "YYYY-MM-DD", "shift": "morning" | "evening" | "tech" | "ops" }

  Admin-only. If `shift` matches the employee's default `shift`, the
  override is still stored — to clear, hit DELETE on the same path
  with `?date=YYYY-MM-DD`.
  """
  def set_shift_override(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      emp = HR.get_employee!(scope, id)

      with {:ok, date} <- parse_iso_date(params["date"]),
           shift when is_binary(shift) <- params["shift"],
           true <- shift in Payroll.HR.ShiftOverride.valid_shifts() do
        case HR.set_shift_override(scope, emp, date, shift) do
          {:ok, o} ->
            json(conn, %{data: %{date: o.date, shift: o.shift, employee_id: o.employee_id}})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: changeset_errors(cs)})
        end
      else
        _ ->
          conn
          |> put_status(:bad_request)
          |> json(%{error: "expected: { date: YYYY-MM-DD, shift: one of morning/evening/tech/ops }"})
      end
    end
  end

  @doc """
  Remove the override so the employee's default `shift` applies on
  that date.

      DELETE /api/v1/employees/:id/shift-override?date=YYYY-MM-DD
  """
  def clear_shift_override(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      emp = HR.get_employee!(scope, id)

      with {:ok, date} <- parse_iso_date(params["date"]) do
        {:ok, n} = HR.clear_shift_override(scope, emp, date)
        json(conn, %{data: %{cleared: n}})
      else
        _ ->
          conn |> put_status(:bad_request) |> json(%{error: "expected ?date=YYYY-MM-DD"})
      end
    end
  end

  defp parse_iso_date(nil), do: :error
  defp parse_iso_date(""), do: :error
  defp parse_iso_date(s) when is_binary(s), do: Date.from_iso8601(s)
  defp parse_iso_date(_), do: :error
end
