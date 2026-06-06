defmodule Payroll.Dashboard do
  @moduledoc """
  Aggregates the data shown on an employee/admin's dashboard:
  attendance summary, leave balance, late marks, and (for admins) pending
  approvals.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.Employee
  alias Payroll.Attendance
  alias Payroll.Attendance.{AttendanceLog, Holiday, LeaveRequest}
  alias Payroll.Payroll, as: PayrollCtx
  alias Payroll.Payroll.Payslip
  alias Payroll.Shifts

  # IST is UTC+5:30; we treat timestamps as IST when comparing to the
  # configured "work_start_time" / "late_after_time" string.
  @ist_offset_seconds 19_800

  @doc """
  Build a snapshot for a single employee — attendance today, leave usage
  this month, late-marks count, latest payslip.
  """
  def for_employee(%Scope{} = scope, %Employee{} = employee) do
    today = Date.utc_today()
    {month_start, month_end} = month_bounds(today)
    {week_start, week_end} = week_bounds(today)

    # A log only counts as "active for today's dashboard" if its
    # work_date equals today's IST date. Without this filter, an
    # employee who forgot to tap out yesterday sees a phantom session
    # carried into today ("You started at 9:42 AM" when she didn't
    # actually check in today). The check-in endpoint already has a
    # parallel guard — see Attendance.check_in/2 lines ~1127 — so
    # tapping Check In creates a clean fresh log for today even if a
    # stale open log lingers in the DB until AutoCheckout closes it.
    # This makes the dashboard self-heal without depending on the
    # AutoCheckout cron running (which is disabled on prod).
    ist_today_for_dashboard =
      DateTime.utc_now()
      |> DateTime.add(19_800, :second)
      |> DateTime.to_date()

    active_log =
      case Attendance.active_log(employee.id) do
        %{work_date: %Date{} = wd} = log ->
          if Date.compare(wd, ist_today_for_dashboard) == :eq, do: log, else: nil

        other ->
          other
      end

    recent_logs = Attendance.list_logs(scope, employee_id: employee.id, limit: 30)

    monthly_logs =
      Enum.filter(recent_logs, fn l ->
        Date.compare(l.work_date, month_start) != :lt and
          Date.compare(l.work_date, month_end) != :gt
      end)

    weekly_logs =
      Enum.filter(monthly_logs, fn l ->
        Date.compare(l.work_date, week_start) != :lt and
          Date.compare(l.work_date, week_end) != :gt
      end)

    # Effective shift for today — honours any per-day shift_overrides
    # row so an employee moved from morning → evening sees the right
    # cutoff + shift label. Without this, Chirag (default morning) on a
    # day flipped to evening would still see "9:15 AM late cutoff" and
    # the dashboard would mark a 3 PM check-in as "late". Same fix
    # already applied in Attendance.check_attendance_window/1.
    effective_shift = Payroll.HR.shift_for_date(employee, today)
    late_after = late_after_for_shift(scope, effective_shift)
    work_start = company_work_start(scope)

    # Use the cutoff frozen on each log at check-in time so a later
    # shifts-table edit can't retroactively re-judge old check-ins.
    # Fall back to the live `late_after` only for pre-backfill rows.
    late_logs_month =
      Enum.filter(monthly_logs, fn l ->
        late?(l.check_in_at, l.late_after_at_check_in || late_after)
      end)

    late_logs_week =
      Enum.filter(weekly_logs, fn l ->
        late?(l.check_in_at, l.late_after_at_check_in || late_after)
      end)

    leave_usage = Attendance.monthly_usage(employee.id, today)

    pending_my_requests =
      from(r in LeaveRequest,
        where: r.employee_id == ^employee.id and r.status == "pending"
      )
      |> Repo.all()

    latest_payslip =
      from(p in Payslip,
        where: p.employee_id == ^employee.id,
        order_by: [desc: p.inserted_at],
        limit: 1
      )
      |> Repo.one()

    salary_structure = PayrollCtx.get_active_salary_structure(employee.id)

    since_joining_stats = since_joining(scope, employee, today)
    # Use the scope-aware variant so each historical log is judged
    # against ITS day's effective shift cutoff, not today's. Without
    # this, an employee moved morning → evening today would have
    # their entire late history re-evaluated against the evening
    # cutoff (3:15 PM) → most April mornings would look "not late"
    # because they were before 15:15 IST.
    late_history = late_marks_since_joining(scope, employee, today)
    # Real leave/admin-marked-absent rows from the DB.
    #
    # Note: the dashboard used to also synthesise "ghost absences"
    # for every working day without a check-in and without a leave.
    # That conflicts with the default-to-worked formula now used
    # for `days_worked` — a day can't be both "worked" in the
    # headline tile and "absent" in the detail panel. Ghost
    # absences are gone; admins still see app-usage gaps via the
    # `days_checked_in` count on the lifetime tile and via the
    # Daily Attendance grid.
    absent_history =
      absences_since_joining(employee, today)
      |> Enum.sort_by(& &1.start_date, {:desc, Date})

    upcoming_leaves = upcoming_leaves(employee, today)

    # Holidays declared by admin. Drives the "Today is a holiday"
    # banner on every employee's dashboard + a small "Upcoming
    # holidays" card so staff can plan around them.
    {today_holiday, upcoming_holidays} = holidays_for_employee(scope, today)

    total_absent_days =
      absent_history
      |> Enum.map(&Decimal.new(to_string(&1.days || "0")))
      |> Enum.reduce(Decimal.new(0), &Decimal.add/2)
      |> Decimal.to_string(:normal)

    # Event shifts the employee is assigned to: today's (if any) +
    # upcoming ones in the next 7 days. Drives the prominent amber
    # banner on the employee dashboard ("📣 Today is Eid mubarak —
    # your shift is 10:00 AM to 7:00 PM").
    {event_today, event_upcoming} = event_shifts_for_employee(scope, employee, today)

    %{
      since_joining: since_joining_stats,
      today: %{
        date: today,
        active_check_in: active_log && %{id: active_log.id, check_in_at: active_log.check_in_at},
        is_late_today:
          case active_log do
            %AttendanceLog{check_in_at: t} = log ->
              late?(t, log.late_after_at_check_in || late_after)

            _ ->
              false
          end,
        # `shift` is the EFFECTIVE shift for today (override-aware);
        # `default_shift` is the employee's permanent shift on file.
        # Frontend renders a "Moved from morning today" banner when
        # the two differ so staff understand why their cutoff changed.
        shift: effective_shift,
        default_shift: employee.shift,
        shift_overridden_today: effective_shift != employee.shift,
        late_after: late_after
      },
      attendance: %{
        days_logged_this_month: length(monthly_logs),
        days_logged_this_week: length(weekly_logs),
        late_marks_this_month: length(late_logs_month),
        late_marks_this_week: length(late_logs_week),
        late_dates: Enum.map(late_logs_month, & &1.work_date),
        late_history: late_history,
        absent_history: absent_history,
        total_absent_days: total_absent_days,
        recent: Enum.take(recent_logs, 7) |> Enum.map(&render_log/1)
      },
      leave: %{
        usage_this_month: leave_usage,
        my_pending_requests: length(pending_my_requests),
        # Approved + pending leaves that start today or later. Drives
        # the "🌴 Casual leave on 16 May — Approved" banner on the
        # employee dashboard so they see their booked time off before
        # the date arrives. Auto-disappears once the leave end date
        # has passed (no more rows match).
        upcoming: upcoming_leaves
      },
      holiday: %{
        # Non-nil iff today is a company holiday — admin declared this
        # date off via /admin/holidays. The frontend shows a 🎉 banner
        # so the employee knows not to check in. Mirrors the snapshot
        # cron / auto-mark-absent logic which already skips holidays.
        today: today_holiday,
        # Next ~30 days of upcoming holidays for the planning card.
        upcoming: upcoming_holidays
      },
      event: %{
        # The event shift the employee is on TODAY, if any. Drives the
        # big amber banner ("📣 Today is Eid mubarak — your shift is
        # 10:00 AM to 7:00 PM. Late after 10:15."). Nil on normal days.
        today: event_today,
        # Event shifts the employee is assigned to in the next 7 days
        # (excluding today). Drives the smaller "📅 Upcoming events"
        # card so staff can plan around them.
        upcoming: event_upcoming
      },
      pay: %{
        latest_payslip:
          if(latest_payslip,
            do: %{
              id: latest_payslip.id,
              gross: latest_payslip.gross,
              net: latest_payslip.net,
              deductions: latest_payslip.deductions,
              period_start: latest_payslip.snapshot && latest_payslip.snapshot["period_start"],
              period_end: latest_payslip.snapshot && latest_payslip.snapshot["period_end"]
            }
          ),
        # Live monthly breakdown from the CURRENT active salary structure.
        # The mobile / web dashboard surfaces this so admins/employees see
        # what they're going to be paid going forward — independent of
        # whether last month's payslip has been generated yet.
        current_salary: current_salary_summary(salary_structure),
        has_salary_structure: not is_nil(salary_structure)
      },
      settings: %{
        work_start_time: work_start,
        late_after_time: late_after,
        shift: employee.shift
      }
    }
  end

  # Returns `{today_holiday_or_nil, upcoming_holidays}` for the
  # employee's company. `today_holiday` is a `%{name, date}` if the
  # given `today` is a holiday, else nil. `upcoming` is the next 30
  # days of holidays (including today). Used by `for_employee/2` to
  # drive the dashboard holiday banner.
  defp holidays_for_employee(%Scope{} = scope, %Date{} = today) do
    company_id = Scope.company_id(scope)
    horizon = Date.add(today, 30)

    rows =
      from(h in Holiday,
        where:
          h.company_id == ^company_id and h.date >= ^today and h.date <= ^horizon,
        order_by: [asc: h.date],
        select: %{id: h.id, name: h.name, date: h.date}
      )
      |> Repo.all()

    today_holiday = Enum.find(rows, &(Date.compare(&1.date, today) == :eq))
    upcoming = Enum.reject(rows, &(Date.compare(&1.date, today) == :eq))

    {today_holiday, upcoming}
  end

  # Returns a {monthly_gross, monthly_deductions, monthly_net,
  # annual_ctc} snapshot of the current active salary structure, used
  # on the dashboard to show employees their up-to-date pay even if
  # the last actual payslip is stale.
  defp current_salary_summary(nil), do: nil

  defp current_salary_summary(structure) do
    components = structure.pay_components || []

    {earnings, deductions} =
      Enum.reduce(components, {Decimal.new(0), Decimal.new(0)}, fn c, {e, d} ->
        amount = c.amount || Decimal.new(0)

        case c.kind do
          "earning" -> {Decimal.add(e, amount), d}
          "deduction" -> {e, Decimal.add(d, amount)}
          _ -> {e, d}
        end
      end)

    net = Decimal.sub(earnings, deductions)

    %{
      monthly_gross: earnings,
      monthly_deductions: deductions,
      monthly_net: net,
      ctc_annual: structure.ctc_annual,
      effective_from: structure.effective_from
    }
  end

  # Kept for any callers that still want the employee's DEFAULT shift
  # cutoff — but the dashboard now uses `late_after_for_shift/2` with
  # the override-aware effective shift instead.
  defp late_after_for_employee(%Scope{} = scope, %Employee{shift: shift}) do
    late_after_for_shift(scope, shift)
  end

  @doc """
  Resolve the late-after cutoff (HH:MM string in IST) for a given
  shift code in the scoped company. Exposed because the
  late-coming report aggregates across many employees and needs
  the same resolution logic as the dashboard.
  """
  def late_after_for_shift(%Scope{company: company}, shift) do
    # New source of truth: the shifts table. Falls back to the
    # legacy Company.*_late_after_time columns for the four
    # original codes so anything we missed during the refactor
    # still resolves to a sensible value. Custom shifts created
    # via the Team Timings panel only resolve via Payroll.Shifts.
    case company && Payroll.Shifts.get_active_shift(company.id, shift) do
      %Payroll.Shifts.Shift{late_after_time: t} when is_binary(t) and t != "" ->
        t

      _ ->
        case shift do
          "evening" -> (company && company.evening_late_after_time) || "14:15"
          "tech" -> (company && company.tech_late_after_time) || "09:15"
          "ops" -> (company && company.ops_late_after_time) || "09:15"
          _ -> (company && company.morning_late_after_time) || "07:15"
        end
    end
  end

  defp week_bounds(%Date{} = d) do
    # ISO week — Monday as start
    iso_dow = Date.day_of_week(d)
    start = Date.add(d, -(iso_dow - 1))
    finish = Date.add(start, 6)
    {start, finish}
  end

  @doc """
  Admin-only: pending approvals (leaves + late check-ins) across the
  company. Each item is tagged with `:kind` so the frontend can render
  + route the action appropriately. Sorted newest-first.

  Late check-ins use the same Auto-marked filter as everywhere else
  so cron-generated no-show rows don't pollute the queue.
  """
  def admin_pending_approvals(%Scope{} = scope) do
    if not Scope.admin?(scope) do
      []
    else
      company_id = Scope.company_id(scope)

      leaves =
        from(r in LeaveRequest,
          join: e in Employee,
          on: r.employee_id == e.id,
          where: e.company_id == ^company_id and r.status == "pending",
          order_by: [asc: r.inserted_at],
          preload: [employee: :user, leave_type: []]
        )
        |> Repo.all()
        |> Enum.map(fn r ->
          is_emergency? = r.leave_type && r.leave_type.code == "EML"

          %{
            # Emergency leaves get a distinct kind so the admin
            # dashboard can surface them at the top with a 🚨 badge.
            # Regular pending leaves stay under kind: "leave".
            kind: if(is_emergency?, do: "emergency_leave", else: "leave"),
            id: r.id,
            employee: %{
              id: r.employee.id,
              employee_code: r.employee.employee_code,
              name: r.employee.user && r.employee.user.name
            },
            leave_type: r.leave_type && %{id: r.leave_type.id, name: r.leave_type.name, code: r.leave_type.code},
            start_date: r.start_date,
            end_date: r.end_date,
            days: r.days,
            reason: r.reason,
            submitted_at: r.inserted_at,
            hours_pending: hours_since(r.inserted_at)
          }
        end)

      late_checkins =
        from(l in AttendanceLog,
          join: e in Employee,
          on: l.employee_id == e.id,
          where:
            e.company_id == ^company_id and l.review_status == "pending" and
              not is_nil(l.late_reason) and l.late_reason != "" and
              not like(l.late_reason, "Auto-marked%"),
          order_by: [asc: l.inserted_at],
          preload: [employee: :user]
        )
        |> Repo.all()
        |> Enum.map(fn l ->
          %{
            kind: "late_check_in",
            id: l.id,
            employee: %{
              id: l.employee.id,
              employee_code: l.employee.employee_code,
              name: l.employee.user && l.employee.user.name
            },
            work_date: l.work_date,
            check_in_at: l.check_in_at,
            late_reason: l.late_reason,
            submitted_at: l.inserted_at,
            hours_pending: hours_since(l.inserted_at)
          }
        end)

      reimbursements =
        from(c in Payroll.Reimbursements.Claim,
          join: e in Employee,
          on: c.employee_id == e.id,
          where: e.company_id == ^company_id and c.status == "pending",
          order_by: [asc: c.inserted_at],
          preload: [employee: :user, reimbursement_type: []]
        )
        |> Repo.all()
        |> Enum.map(fn c ->
          %{
            kind: "reimbursement",
            id: c.id,
            employee: %{
              id: c.employee.id,
              employee_code: c.employee.employee_code,
              name: c.employee.user && c.employee.user.name
            },
            category:
              (c.reimbursement_type && c.reimbursement_type.name) || c.category,
            amount: c.amount,
            expense_date: c.expense_date,
            description: c.description,
            submitted_at: c.inserted_at,
            hours_pending: hours_since(c.inserted_at)
          }
        end)

      (leaves ++ late_checkins ++ reimbursements)
      |> Enum.sort_by(& &1.submitted_at, {:desc, DateTime})
    end
  end

  @doc """
  Admin-only: summary of all pending approvals across the company.
  Counts three categories:
    * pending_leaves        — leave_requests with status "pending"
    * pending_late_reviews  — attendance_logs with review_status "pending"
                              (late check-ins awaiting admin review)
    * pending_reimbursements — claims with status "pending"

  Total is the sum. Frontend uses this for the dashboard badge.
  """
  def admin_pending_approvals_summary(%Scope{} = scope) do
    if not Scope.admin?(scope) do
      %{total: 0, leaves: 0, emergency_leaves: 0, late_reviews: 0, reimbursements: 0}
    else
      company_id = Scope.company_id(scope)

      # Per-user dismiss timestamps — when an admin visits the relevant
      # page we stamp it as "seen" and only items newer than the stamp
      # contribute to the badge. Default is the unix epoch so unseen
      # users see every pending item.
      dismissed = (scope.user && scope.user.notification_dismissed_at) || %{}
      reimb_after = dismissed_after(dismissed, "reimbursements")
      attendance_after = dismissed_after(dismissed, "attendance")
      leaves_after = dismissed_after(dismissed, "leaves")

      leaves =
        from(r in LeaveRequest,
          join: e in Employee,
          on: r.employee_id == e.id,
          left_join: lt in assoc(r, :leave_type),
          where:
            e.company_id == ^company_id and r.status == "pending" and
              r.inserted_at > ^leaves_after and
              (is_nil(lt.code) or lt.code != "EML"),
          select: count(r.id)
        )
        |> Repo.one()

      # Emergency leaves are counted separately so the dashboard
      # can render a 🚨 callout that's louder than the regular
      # pending-leaves badge.
      emergency_leaves =
        from(r in LeaveRequest,
          join: e in Employee,
          on: r.employee_id == e.id,
          join: lt in assoc(r, :leave_type),
          where:
            e.company_id == ^company_id and r.status == "pending" and
              r.inserted_at > ^leaves_after and lt.code == "EML",
          select: count(r.id)
        )
        |> Repo.one()

      # Only TRULY pending late check-ins count toward the badge.
      # Once an admin reviews and approves (or rejects) a late check-in, it
      # should drop off the queue — even if late_reason is still set.
      # Also exclude auto-marked absent rows (synthetic logs created by
      # `AttendanceCron.mark_absent_auto` and `sync_attendance_log!`)
      # so a no-show doesn't get surfaced as a late-checkin.
      late_reviews =
        from(a in AttendanceLog,
          join: e in Employee,
          on: a.employee_id == e.id,
          where:
            e.company_id == ^company_id and a.review_status == "pending" and
              a.inserted_at > ^attendance_after and
              not is_nil(a.late_reason) and a.late_reason != "" and
              not like(a.late_reason, "Auto-marked%"),
          select: count(a.id)
        )
        |> Repo.one()

      reimbursements =
        from(c in Payroll.Reimbursements.Claim,
          join: e in Employee,
          on: c.employee_id == e.id,
          where:
            e.company_id == ^company_id and c.status == "pending" and
              c.inserted_at > ^reimb_after,
          select: count(c.id)
        )
        |> Repo.one()

      %{
        total: leaves + emergency_leaves + late_reviews + reimbursements,
        leaves: leaves,
        emergency_leaves: emergency_leaves,
        late_reviews: late_reviews,
        reimbursements: reimbursements
      }
    end
  end

  defp dismissed_after(map, key) when is_map(map) do
    case Map.get(map, key) do
      ts when is_binary(ts) ->
        case DateTime.from_iso8601(ts) do
          {:ok, dt, _} -> dt
          _ -> ~U[1970-01-01 00:00:00Z]
        end

      _ ->
        ~U[1970-01-01 00:00:00Z]
    end
  end

  defp dismissed_after(_, _), do: ~U[1970-01-01 00:00:00Z]

  # ----- Since-joining stats -----

  @doc """
  Returns expected working days (calendar days minus Sundays minus company
  holidays) and actual days worked (attendance logs) between the employee's
  joining date and `today` (inclusive on both ends).
  """
  def since_joining(%Scope{} = scope, %Employee{date_of_joining: nil}, _today) do
    %{
      joining_date: nil,
      working_days: 0,
      days_worked: 0,
      days_checked_in: 0,
      leaves_taken: 0,
      days_absent: 0,
      half_days: 0
    }
    |> Map.put(:company_id, Scope.company_id(scope))
  end

  def since_joining(%Scope{} = scope, %Employee{} = employee, %Date{} = today) do
    joining = employee.date_of_joining

    # If joining is in the future, return zeros (defensive)
    if Date.compare(joining, today) == :gt do
      %{
        joining_date: joining,
        working_days: 0,
        days_worked: 0,
        days_checked_in: 0,
        leaves_taken: 0,
        days_absent: 0
      }
    else
      company_id = Scope.company_id(scope)

      holidays =
        from(h in Holiday,
          where:
            h.company_id == ^company_id and h.date >= ^joining and h.date <= ^today,
          select: h.date
        )
        |> Repo.all()
        |> MapSet.new()

      weekly_off = Payroll.Accounts.Company.weekly_off_set(scope.company)
      working_days = count_working_days(joining, today, holidays, weekly_off)

      # Raw count of attendance_log rows — what the app actually
      # recorded. Kept around for transparency but no longer the
      # primary "days worked" metric (the app rollout is recent
      # and most employees worked many days without check-in).
      days_checked_in =
        from(l in AttendanceLog,
          where:
            l.employee_id == ^employee.id and l.work_date >= ^joining and
              l.work_date <= ^today,
          select: count(l.id, :distinct)
        )
        |> Repo.one()
        |> Kernel.||(0)

      # Days explicitly marked Absent by admin in attendance review.
      # We trust these as real (admin took an action). Gap days
      # WITHOUT a check-in and WITHOUT a leave default to "worked"
      # — Himanshu's request: if he didn't take leave, he was at
      # work, even if he forgot to open the app.
      #
      # EXCLUDE days that also have an approved leave — leave wins.
      # Without this, a single day with BOTH an admin-absent mark
      # AND an approved leave gets debited twice (once via
      # leaves_taken, once via days_absent), so days_worked silently
      # loses an extra day per such double-charged day. Repro:
      # Himanshu 2026-06-05 (admin marked absent + OTH leave both
      # for the same date) → days_worked 31 instead of 32.
      days_absent =
        from(l in AttendanceLog, as: :log,
          where:
            l.employee_id == ^employee.id and l.work_date >= ^joining and
              l.work_date <= ^today and l.review_status == "absent" and
              not exists(
                from r in LeaveRequest,
                  where:
                    r.employee_id == parent_as(:log).employee_id and
                      r.status == "approved" and
                      r.start_date <= parent_as(:log).work_date and
                      r.end_date >= parent_as(:log).work_date,
                  select: 1
              ),
          select: count(l.id, :distinct)
        )
        |> Repo.one()
        |> Kernel.||(0)

      # Half-day count since joining. Each half-day subtracts 0.5
      # from days_worked — without this, "Days Worked 32 / 35" hid
      # the fact that one of those 32 was actually a half-shift.
      # Repro: Anubhav (emp 14) on 2026-06-05 — 1 half-day, but the
      # tile read 32/35 instead of 31.5/35. Now matches the salary-
      # slip semantics where a half-day contributes 0.5 day units.
      half_days_count =
        from(l in AttendanceLog,
          where:
            l.employee_id == ^employee.id and l.work_date >= ^joining and
              l.work_date <= ^today and l.review_status == "half_day",
          select: count(l.id, :distinct)
        )
        |> Repo.one()
        |> Kernel.||(0)

      # Approved leaves that touch the [joining .. today] window. We
      # fetch the whole rows (not sum(r.days)) because a leave that
      # starts today and ends tomorrow shouldn't contribute its full
      # days yet — only the past+today portion counts. Without this
      # clamp, an employee on a 2-day leave starting today would see
      # days_worked drop by 2 the moment the leave was approved,
      # while working_days_since_joining only includes today. The
      # tile then read "20 / 23 worked · 3 leaves" instead of the
      # internally-consistent "21 / 23 worked · 2 leaves" — and
      # Anubhav's lifetime card on 2026-05-22 made this visible.
      future_leaves =
        from(r in LeaveRequest,
          where:
            r.employee_id == ^employee.id and r.status == "approved" and
              r.start_date <= ^today and r.end_date >= ^joining,
          select: %{start_date: r.start_date, end_date: r.end_date, days: r.days}
        )
        |> Repo.all()

      leaves_taken_dec =
        Enum.reduce(future_leaves, Decimal.new(0), fn r, acc ->
          # Overlap of [r.start_date, r.end_date] with [joining, today]
          ov_start =
            if Date.compare(r.start_date, joining) == :lt, do: joining, else: r.start_date

          ov_end =
            if Date.compare(r.end_date, today) == :gt, do: today, else: r.end_date

          cond do
            Date.compare(ov_start, ov_end) == :gt ->
              acc

            true ->
              # Use WORKING-day units on both sides of the ratio (was
              # calendar days, which mismatched r.days's working-day
              # semantics and produced fractional counts for in-progress
              # leaves spanning Sundays — see Arbaz's leave 116 on
              # 2026-05-26: 11 working days × (2 calendar / 12 calendar)
              # = 1.833 instead of the correct 2.0).
              #
              # Now: total_working covers the full leave span, and
              # overlap_working covers only the past + today portion.
              # For non-half-day leaves the math collapses to
              # overlap_working exactly. Half-day leaves (r.days = 0.5)
              # still prorate cleanly because the ratio stays well-
              # defined.
              total_working =
                Attendance.working_days_between(company_id, r.start_date, r.end_date)

              overlap_working =
                Attendance.working_days_between(company_id, ov_start, ov_end)

              cond do
                Decimal.compare(total_working, Decimal.new(0)) == :eq ->
                  acc

                Decimal.compare(overlap_working, Decimal.new(0)) == :eq ->
                  acc

                true ->
                  full_days = to_decimal(r.days)
                  fraction = Decimal.div(overlap_working, total_working)
                  Decimal.add(acc, Decimal.mult(full_days, fraction))
              end
          end
        end)

      # default-to-worked: working_days minus leaves minus admin-marked
      # absences. If neither leave nor absent record exists, the day
      # counts as worked. Half-day leaves contribute 0.5.
      #
      # EXCEPT for today specifically: the day isn't over yet, so we
      # don't auto-credit it until something actually happens. Otherwise
      # a brand-new employee like Sagar (joined 2026-06-02, hasn't
      # tapped Check In yet, no leave on file) saw "1 / 1 days worked"
      # on his own dashboard, which read like "you've completed today"
      # before he even arrived. Past gap days still default to worked
      # (the original rule for forgot-to-tap days).
      raw_days_worked_dec =
        Decimal.new(working_days)
        |> Decimal.sub(leaves_taken_dec)
        |> Decimal.sub(Decimal.new(days_absent))
        # Half-days contribute 0.5 to days_worked, so subtract the
        # OTHER 0.5 from working_days here (each half_day_count
        # represents one calendar working day that's only worth half
        # a day's work).
        |> Decimal.sub(Decimal.mult(Decimal.new(half_days_count), Decimal.from_float(0.5)))
        |> Decimal.max(Decimal.new(0))

      days_worked_dec =
        if today_counts_as_pending?(employee.id, today, holidays, weekly_off) do
          # Today is a working day, employee has no check-in and no
          # leave covering it → don't include it in days_worked yet.
          Decimal.max(Decimal.sub(raw_days_worked_dec, Decimal.new(1)), Decimal.new(0))
        else
          raw_days_worked_dec
        end

      %{
        joining_date: joining,
        working_days: working_days,
        # Both fields surfaced as number-able values; the frontend
        # picks a sensible display. days_worked may be fractional
        # if half-day leaves are in play.
        days_worked: decimal_to_number(days_worked_dec),
        days_checked_in: days_checked_in,
        leaves_taken: decimal_to_number(leaves_taken_dec),
        days_absent: days_absent,
        half_days: half_days_count
      }
    end
  end

  # True iff `today` is a working day for this employee, AND they
  # have no attendance log of any kind for today, AND no pending /
  # approved leave covers today. In that state today shouldn't be
  # counted as "worked yet" — the day is still in progress, the
  # employee hasn't tapped in, and treating it as worked makes the
  # personal dashboard read "1 / 1 days worked" before the employee
  # has even arrived (Sagar repro 2026-06-02).
  defp today_counts_as_pending?(employee_id, %Date{} = today, holidays, weekly_off) do
    is_working_day =
      not MapSet.member?(holidays, today) and
        not MapSet.member?(weekly_off, Date.day_of_week(today))

    if not is_working_day do
      false
    else
      has_log =
        Repo.exists?(
          from l in AttendanceLog,
            where: l.employee_id == ^employee_id and l.work_date == ^today
        )

      has_leave =
        Repo.exists?(
          from r in LeaveRequest,
            where:
              r.employee_id == ^employee_id and r.status in ["pending", "approved"] and
                r.start_date <= ^today and r.end_date >= ^today
        )

      not has_log and not has_leave
    end
  end

  # Pre-existing rows can come back as a float; normalise.
  defp to_decimal(%Decimal{} = d), do: d
  defp to_decimal(n) when is_integer(n), do: Decimal.new(n)
  defp to_decimal(n) when is_float(n), do: Decimal.from_float(n)
  defp to_decimal(n) when is_binary(n), do: Decimal.new(n)
  defp to_decimal(_), do: Decimal.new(0)

  # Render a Decimal as an integer when it has no fractional part,
  # otherwise as a float — keeps the JSON tidy (15 vs 15.0).
  defp decimal_to_number(%Decimal{} = d) do
    if Decimal.equal?(d, Decimal.round(d, 0)) do
      Decimal.to_integer(Decimal.round(d, 0))
    else
      Decimal.to_float(d)
    end
  end

  # Iterate from `from_date` to `to_date` inclusive, counting days that
  # are neither weekly-off nor company holidays. `weekly_off` is a
  # MapSet of ISO weekdays (1=Mon..7=Sun) — typically just [7] but
  # configurable per company.
  defp count_working_days(%Date{} = from_date, %Date{} = to_date, %MapSet{} = holidays, %MapSet{} = weekly_off) do
    Date.range(from_date, to_date)
    |> Enum.count(fn d ->
      not MapSet.member?(weekly_off, Date.day_of_week(d)) and
        not MapSet.member?(holidays, d)
    end)
  end

  @doc """
  All late check-ins since the employee's joining date — each row carries
  the reason the employee gave (if any) plus the actual check-in time.

  Per-log late-cutoff resolution: each historical log is evaluated
  against its OWN day's effective shift cutoff, not today's. So if
  Atul was on morning shift in April (cutoff 7:15 AM) and got moved
  to evening on 12 May (cutoff 3:15 PM), the April logs are filtered
  against 7:15 and the 12 May log against 3:15.

  The 4-arity version below accepts an explicit scope and is what
  callers should prefer. The 3-arity version is kept for backward
  compatibility with old callsites — falls back to a single cutoff
  (same behaviour as before, slightly wrong if there are overrides
  in the period, but unlikely to break anything).
  """
  def late_marks_since_joining(%Employee{date_of_joining: nil}, _today, _late_after), do: []

  def late_marks_since_joining(%Employee{} = emp, %Date{} = today, late_after) do
    joining = emp.date_of_joining

    if Date.compare(joining, today) == :gt do
      []
    else
      from(l in AttendanceLog,
        where:
          l.employee_id == ^emp.id and l.work_date >= ^joining and
            l.work_date <= ^today and
            not is_nil(l.late_reason) and l.late_reason != "" and
            not like(l.late_reason, "Auto-marked%"),
        order_by: [desc: l.work_date],
        select: %{
          id: l.id,
          work_date: l.work_date,
          check_in_at: l.check_in_at,
          late_reason: l.late_reason,
          review_status: l.review_status,
          # Pulled in so the filter below uses each log's frozen cutoff
          # rather than the live `late_after` (which changes any time
          # admin edits the shifts table).
          late_after_at_check_in: l.late_after_at_check_in
        }
      )
      |> Repo.all()
      |> Enum.filter(fn l ->
        late?(l.check_in_at, l.late_after_at_check_in || late_after)
      end)
    end
  end

  @doc """
  Override-aware variant of `late_marks_since_joining/3`. Computes the
  late_after cutoff per-log by:

    1. Loading all shift_overrides for the employee across [joining..today].
    2. For each log: effective shift = override.shift if exists for that
       work_date, else employee.shift.
    3. Resolve that shift's late_after_time via the Shifts table.
    4. Apply `late?(check_in_at, per_day_late_after)`.

  Callers (dashboard, employee profile endpoint) should use this
  instead of the 3-arity version when accuracy matters across
  override periods.
  """
  def late_marks_since_joining(%Scope{} = scope, %Employee{} = emp, %Date{} = today) do
    joining = emp.date_of_joining
    cond do
      is_nil(joining) ->
        []

      Date.compare(joining, today) == :gt ->
        []

      true ->
        overrides = Payroll.HR.shift_overrides_for_employee_range(emp.id, joining, today)

        logs =
          from(l in AttendanceLog,
            where:
              l.employee_id == ^emp.id and l.work_date >= ^joining and
                l.work_date <= ^today and
                not is_nil(l.late_reason) and l.late_reason != "" and
                not like(l.late_reason, "Auto-marked%"),
            order_by: [desc: l.work_date],
            select: %{
              id: l.id,
              work_date: l.work_date,
              check_in_at: l.check_in_at,
              late_reason: l.late_reason,
              review_status: l.review_status
            }
          )
          |> Repo.all()

        # Per-day late_after — memoised by shift code so we don't
        # re-resolve 30 days × 1 shifts table lookup.
        late_after_cache = %{}

        {late_logs, _cache} =
          Enum.reduce(logs, {[], late_after_cache}, fn log, {acc, cache} ->
            effective_shift = Map.get(overrides, log.work_date, emp.shift)

            {late_after, cache} =
              case Map.get(cache, effective_shift) do
                nil ->
                  la = late_after_for_shift(scope, effective_shift)
                  {la, Map.put(cache, effective_shift, la)}

                la ->
                  {la, cache}
              end

            if late?(log.check_in_at, late_after) do
              {[log | acc], cache}
            else
              {acc, cache}
            end
          end)

        Enum.reverse(late_logs)
    end
  end

  @doc """
  Synthesised absence records for working days from joining → yesterday
  where the employee did NOT check in AND has NO approved/pending leave
  on file. These are "ghost absences" — Divya wants them to surface in
  the Absent / Leaves detail panel with a default reason rather than
  silently disappearing.

  Today itself is excluded (the day isn't over yet — the employee might
  still check in or apply for a half-day). Sundays + company holidays
  are skipped because they aren't working days.

  Returns the same shape as `absences_since_joining/2` so the two lists
  can be merged before rendering. `id` is a negative integer derived
  from the date so React keys stay unique and never collide with real
  leave_request ids (which are positive).
  """
  def ghost_absences_since_joining(%Employee{date_of_joining: nil}, _today, _company_id), do: []

  def ghost_absences_since_joining(%Employee{} = emp, %Date{} = today, company_id) do
    joining = emp.date_of_joining
    upto = Date.add(today, -1)

    cond do
      Date.compare(joining, upto) == :gt ->
        []

      true ->
        # Days that DO have an attendance log of any kind — covers
        # check-ins, half-days, and admin-marked absent rows (which
        # also write an attendance_log via sync_attendance_log).
        log_dates =
          from(a in AttendanceLog,
            where:
              a.employee_id == ^emp.id and a.work_date >= ^joining and
                a.work_date <= ^upto,
            select: a.work_date
          )
          |> Repo.all()
          |> MapSet.new()

        # Days covered by any non-rejected leave request.
        leave_dates =
          from(r in LeaveRequest,
            where:
              r.employee_id == ^emp.id and
                r.status in ["approved", "pending"] and
                r.start_date <= ^upto and r.end_date >= ^joining,
            select: {r.start_date, r.end_date}
          )
          |> Repo.all()
          |> Enum.flat_map(fn {s, e} -> Date.range(s, e) |> Enum.to_list() end)
          |> MapSet.new()

        holidays =
          from(h in Holiday,
            where:
              h.company_id == ^company_id and h.date >= ^joining and
                h.date <= ^upto,
            select: h.date
          )
          |> Repo.all()
          |> MapSet.new()

        weekly_off =
          case Repo.get(Payroll.Accounts.Company, company_id) do
            %Payroll.Accounts.Company{} = c -> Payroll.Accounts.Company.weekly_off_set(c)
            _ -> MapSet.new([7])
          end

        Date.range(joining, upto)
        |> Enum.filter(fn d ->
          not MapSet.member?(weekly_off, Date.day_of_week(d)) and
            not MapSet.member?(holidays, d) and
            not MapSet.member?(log_dates, d) and
            not MapSet.member?(leave_dates, d)
        end)
        |> Enum.map(fn d ->
          %{
            # Negative id from Gregorian day-count → unique per date,
            # guaranteed not to collide with real LeaveRequest ids.
            id: -Date.to_gregorian_days(d),
            start_date: d,
            end_date: d,
            days: Decimal.new(1),
            reason: "Did not come (no information given)",
            status: "absent",
            leave_type: "Absent (no record)"
          }
        end)
    end
  end

  @doc """
  Leaves that are either currently in progress or scheduled for a
  future date — i.e. `end_date >= today` and status is approved or
  pending. Used by the dashboard to render an upcoming-leave banner
  that auto-clears once the leave end date has passed.
  """
  def upcoming_leaves(%Employee{} = emp, %Date{} = today) do
    rows =
      from(r in LeaveRequest,
        left_join: lt in assoc(r, :leave_type),
        where:
          r.employee_id == ^emp.id and
            r.status in ["approved", "pending"] and
            r.end_date >= ^today,
        order_by: [asc: r.start_date],
        select: %{
          id: r.id,
          start_date: r.start_date,
          end_date: r.end_date,
          days: r.days,
          reason: r.reason,
          status: r.status,
          leave_type: lt.name
        }
      )
      |> Repo.all()

    # Reload full LeaveRequest structs for the withdraw check (so the
    # function gets a typed struct rather than the projection map).
    full_by_id =
      Repo.all(
        from r in LeaveRequest, where: r.id in ^Enum.map(rows, & &1.id)
      )
      |> Map.new(fn r -> {r.id, r} end)

    emp_with_company = Repo.preload(emp, :company)

    Enum.map(rows, fn row ->
      full = Map.get(full_by_id, row.id)
      can = full && Payroll.Attendance.can_employee_withdraw?(full, emp_with_company)
      Map.put(row, :can_withdraw, !!can)
    end)
  end

  @doc """
  All absences / leaves (non-rejected, non-cancelled) since the
  employee's joining date — past, present AND future. Used by the
  dashboard's "Absent / Leaves" tile + detail panel.

  Future leaves are included so the tile count stays consistent with
  the upcoming-leave banner above it: an approved leave for next week
  bumps both the banner AND the tile to 1, instead of the banner
  showing the booking while the tile still reads 0 (which Divya
  reported as confusing).
  """
  def absences_since_joining(%Employee{date_of_joining: nil}, _today), do: []

  def absences_since_joining(%Employee{} = emp, %Date{} = today) do
    joining = emp.date_of_joining

    if Date.compare(joining, today) == :gt do
      []
    else
      from(r in LeaveRequest,
        left_join: lt in assoc(r, :leave_type),
        where:
          r.employee_id == ^emp.id and r.status == "approved" and
            r.start_date >= ^joining and
            # Exclude the cron-generated "Auto-marked" rows (no-show
            # absences). Admin-marked absences ARE counted as leaves
            # taken — user clarified 2026-05-18 that an admin choosing
            # to mark someone absent IS a leave deduction.
            (is_nil(r.reason) or not like(r.reason, "Auto-marked%")),
        # desc order puts the most recent / upcoming leaves at the
        # top of the detail panel — that's what the employee usually
        # wants to verify first.
        #
        # Only APPROVED leaves contribute to the Absent / Leaves tile
        # and history. Pending requests still show up in the upcoming-
        # leave banner above (where they read "WAITING"), but they
        # don't get counted as actual time off until admin acts.
        # Fixed 2026-05-18 — previously this filtered out only rejected
        # and cancelled, so a 12-day pending earned-leave was bumping
        # everyone's "Days you took off" by 12.
        order_by: [desc: r.start_date],
        select: %{
          id: r.id,
          start_date: r.start_date,
          end_date: r.end_date,
          days: r.days,
          reason: r.reason,
          status: r.status,
          leave_type: lt.name
        }
      )
      |> Repo.all()
    end
  end

  # ----- Late-mark logic -----

  @doc """
  Returns true if the given UTC check-in time is "late" — strictly after the
  company's late_after_time, interpreted in IST.
  """
  def late?(%DateTime{} = utc_dt, late_after_str) do
    case parse_hhmm(late_after_str) do
      {:ok, hh, mm} ->
        ist_dt = DateTime.add(utc_dt, @ist_offset_seconds, :second)
        actual_minutes = ist_dt.hour * 60 + ist_dt.minute
        cutoff_minutes = hh * 60 + mm
        actual_minutes > cutoff_minutes

      :error ->
        false
    end
  end

  def late?(_, _), do: false

  defp parse_hhmm(s) when is_binary(s) do
    with [h, m] <- String.split(s, ":", parts: 2),
         {hh, ""} <- Integer.parse(h),
         {mm, ""} <- Integer.parse(m),
         true <- hh in 0..23 and mm in 0..59 do
      {:ok, hh, mm}
    else
      _ -> :error
    end
  end

  defp parse_hhmm(_), do: :error

  defp hours_since(%DateTime{} = ts) do
    DateTime.diff(DateTime.utc_now(), ts, :second) |> div(3600)
  end

  defp month_bounds(%Date{} = d) do
    s = %{d | day: 1}
    last = :calendar.last_day_of_the_month(d.year, d.month)
    e = %{d | day: last}
    {s, e}
  end

  defp company_work_start(%Scope{company: %{work_start_time: t}}) when is_binary(t), do: t
  defp company_work_start(_), do: "09:30"

  defp company_late_after(%Scope{company: %{late_after_time: t}}) when is_binary(t), do: t
  defp company_late_after(_), do: "10:00"

  defp render_log(l) do
    %{
      id: l.id,
      work_date: l.work_date,
      check_in_at: l.check_in_at,
      check_out_at: l.check_out_at,
      hours:
        if(l.check_out_at,
          do: Float.round(DateTime.diff(l.check_out_at, l.check_in_at) / 3600.0, 2),
          else: nil
        )
    }
  end

  # Returns {today_event, upcoming_events_next_7d} for the given
  # employee. Each is a small map with the event-shift fields the
  # employee dashboard banner needs. `today_event` is nil on a normal
  # (non-event) day. `upcoming_events_next_7d` is a list — may be
  # empty when nothing's scheduled.
  defp event_shifts_for_employee(scope, %Employee{} = employee, today) do
    upper = Date.add(today, 7)

    all = Shifts.list_event_shifts(scope, today, upper)

    mine =
      Enum.filter(all, fn %{employee_ids: ids} -> employee.id in ids end)

    {today_list, upcoming_list} =
      Enum.split_with(mine, fn %{shift: s} -> s.event_date == today end)

    today_event =
      case today_list do
        [first | _] -> render_event_shift(first.shift)
        [] -> nil
      end

    upcoming =
      upcoming_list
      |> Enum.sort_by(fn %{shift: s} -> s.event_date end, Date)
      |> Enum.map(fn %{shift: s} -> render_event_shift(s) end)

    {today_event, upcoming}
  end

  defp render_event_shift(s) do
    %{
      id: s.id,
      name: s.name,
      emoji: s.emoji || "🎉",
      event_date: s.event_date,
      start_time: s.start_time,
      end_time: s.end_time,
      late_after_time: s.late_after_time
    }
  end
end
