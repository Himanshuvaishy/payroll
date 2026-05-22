defmodule PayrollWeb.EmployeeController do
  use PayrollWeb, :controller

  alias Payroll.{Accounts, HR, Repo, Scope}

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      json(conn, %{data: Enum.map(HR.list_employees(scope), &render_employee/1)})
    end
  end

  def show(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id}) do
    cond do
      Scope.admin?(scope) ->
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

    # Admins see anyone in the company; employees only see themselves.
    if not Scope.admin?(scope) and emp.user_id != user.id do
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

      absent_this_month = logs_count.("absent")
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
            late_reason: a.late_reason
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

          if Payroll.Dashboard.late?(l.check_in_at, la) do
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

      total_leaves_taken =
        Enum.reduce(real_leaves, Decimal.new(0), fn r, acc ->
          if r.status == "approved",
            do: Decimal.add(acc, r.days || Decimal.new(0)),
            else: acc
        end)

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
            absent: logs_count.("absent"),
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
            late_reasons: late_reasons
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

  @doc """
  Per-month attendance trend for the line chart on the admin employee
  detail page (web + mobile). Returns the last N months (default 6,
  clamped to 1..24) of working-day totals, "default-to-worked" present
  counts, and an attendance rate (worked / working_days). For the
  current month the window ends at today, not month-end, so the rate
  isn't artificially depressed by future days.

  GET /api/v1/employees/:id/attendance-trend?months=6

  Response:
    %{data: %{months: [%{
      month: "2026-05",      # ISO YYYY-MM
      label: "May 26",       # short human label
      start_date: "2026-05-01",
      end_date: "2026-05-31",
      working_days: 26,
      absent: 1,
      leave_days: 2.0,
      worked: 23.0,          # working_days - absent - leave_days, ≥ 0
      rate: 0.885            # worked / working_days, 0.0 when wd == 0
    }, ...]}}
  """
  def attendance_trend(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id} = params) do
    import Ecto.Query
    alias Payroll.Repo
    alias Payroll.Attendance.{AttendanceLog, LeaveRequest}
    alias Payroll.HR.Holiday

    emp = HR.get_employee!(scope, id)

    cond do
      not Scope.admin?(scope) and emp.user_id != user.id ->
        conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

      true ->
        n =
          (params["months"] || "6")
          |> Integer.parse()
          |> case do
            {x, _} -> x |> max(1) |> min(24)
            :error -> 6
          end

        today = Date.utc_today()
        company_id = Scope.company_id(scope)
        weekly_off = Payroll.Accounts.Company.weekly_off_set(scope.company)

        # First day of the OLDEST month in the window.
        window_start = shift_month_start(today, -(n - 1))

        holidays =
          from(h in Holiday,
            where: h.company_id == ^company_id and h.date >= ^window_start and h.date <= ^today,
            select: h.date
          )
          |> Repo.all()
          |> MapSet.new()

        absent_logs =
          from(l in AttendanceLog,
            where:
              l.employee_id == ^emp.id and l.work_date >= ^window_start and
                l.work_date <= ^today and l.review_status == "absent",
            select: l.work_date
          )
          |> Repo.all()
          |> MapSet.new()

        # Approved leaves whose [start_date, end_date] range intersects
        # the window — used to slice leave days into per-month buckets.
        leaves_in_window =
          from(r in LeaveRequest,
            where:
              r.employee_id == ^emp.id and r.status == "approved" and
                r.start_date <= ^today and r.end_date >= ^window_start,
            select: %{start_date: r.start_date, end_date: r.end_date, days: r.days}
          )
          |> Repo.all()

        months =
          for i <- (n - 1)..0//-1 do
            start_d = shift_month_start(today, -i)
            last_dom = :calendar.last_day_of_the_month(start_d.year, start_d.month)
            end_d_raw = Date.new!(start_d.year, start_d.month, last_dom)
            # Don't count future days for the current month.
            end_d = if Date.compare(end_d_raw, today) == :gt, do: today, else: end_d_raw

            # Also clamp the start to the employee's joining date — pre-
            # hire months should report zeros, not "1 absent" for some
            # leftover log.
            effective_start =
              cond do
                is_nil(emp.date_of_joining) -> start_d
                Date.compare(emp.date_of_joining, start_d) == :gt -> emp.date_of_joining
                true -> start_d
              end

            working_days =
              if Date.compare(effective_start, end_d) == :gt do
                0
              else
                count_working_days(effective_start, end_d, holidays, weekly_off)
              end

            absent_count =
              absent_logs
              |> Enum.count(fn d ->
                Date.compare(d, effective_start) != :lt and Date.compare(d, end_d) != :gt
              end)

            # Leaves overlapping THIS month, in calendar days (we don't
            # have per-leave per-day breakdown for partial overlaps, so
            # we count the overlap in working days only — matches the
            # since-joining formula).
            leave_days_dec =
              Enum.reduce(leaves_in_window, Decimal.new(0), fn r, acc ->
                ov_start =
                  if Date.compare(r.start_date, effective_start) == :lt,
                    do: effective_start,
                    else: r.start_date

                ov_end =
                  if Date.compare(r.end_date, end_d) == :gt,
                    do: end_d,
                    else: r.end_date

                if Date.compare(ov_start, ov_end) == :gt do
                  acc
                else
                  full_days = (r.days || Decimal.new(0)) |> to_decimal_local()
                  total_days = Date.diff(r.end_date, r.start_date) + 1
                  overlap_days = Date.diff(ov_end, ov_start) + 1
                  fraction = Decimal.div(Decimal.new(overlap_days), Decimal.new(total_days))
                  Decimal.add(acc, Decimal.mult(full_days, fraction))
                end
              end)

            worked_dec =
              Decimal.new(working_days)
              |> Decimal.sub(leave_days_dec)
              |> Decimal.sub(Decimal.new(absent_count))
              |> Decimal.max(Decimal.new(0))

            rate =
              if working_days == 0 do
                0.0
              else
                Decimal.div(worked_dec, Decimal.new(working_days))
                |> Decimal.to_float()
              end

            %{
              month: Date.to_iso8601(start_d) |> String.slice(0, 7),
              label: short_month_label(start_d),
              start_date: start_d,
              end_date: end_d,
              working_days: working_days,
              absent: absent_count,
              leave_days: decimal_to_number_local(leave_days_dec),
              worked: decimal_to_number_local(worked_dec),
              rate: Float.round(rate, 4)
            }
          end

        json(conn, %{data: %{months: months}})
    end
  end

  # Returns the first-of-month Date `delta` months from `from_date`.
  # delta=-1 → previous month, 0 → current month, +1 → next month.
  defp shift_month_start(%Date{year: y, month: m}, delta) do
    total = y * 12 + (m - 1) + delta
    new_y = div(total, 12)
    new_m = rem(total, 12) + 1
    Date.new!(new_y, new_m, 1)
  end

  defp short_month_label(%Date{} = d) do
    names = ~w(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)
    "#{Enum.at(names, d.month - 1)} #{d.year |> Integer.to_string() |> String.slice(2, 2)}"
  end

  defp to_decimal_local(%Decimal{} = d), do: d
  defp to_decimal_local(n) when is_integer(n), do: Decimal.new(n)
  defp to_decimal_local(n) when is_float(n), do: Decimal.from_float(n)
  defp to_decimal_local(n) when is_binary(n), do: Decimal.new(n)
  defp to_decimal_local(_), do: Decimal.new(0)

  defp decimal_to_number_local(%Decimal{} = d) do
    if Decimal.equal?(d, Decimal.round(d, 0)) do
      Decimal.to_integer(Decimal.round(d, 0))
    else
      d |> Decimal.round(2) |> Decimal.to_float()
    end
  end

  defp count_working_days(%Date{} = from_date, %Date{} = to_date, %MapSet{} = holidays, %MapSet{} = weekly_off) do
    Date.range(from_date, to_date)
    |> Enum.count(fn d ->
      not MapSet.member?(weekly_off, Date.day_of_week(d)) and
        not MapSet.member?(holidays, d)
    end)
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
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      result =
        Repo.transaction(fn ->
          email = params["email"]

          # Check if a user with this email already exists in our system.
          # If yes: they're an existing person joining this company too — reuse the user.
          # If no:  create a brand new user account.
          user_result =
            case email && Accounts.get_user_by_email(email) do
              nil ->
                Accounts.register_user(%{
                  "email" => email,
                  "name" => params["name"],
                  "phone" => params["phone"],
                  "password" => params["password"] || random_password()
                })

              existing_user ->
                {:ok, existing_user}
            end

          with {:ok, user} <- user_result,
               :ok <- ensure_not_already_employee(scope, user.id),
               {:ok, _m} <- find_or_create_membership(scope.company.id, user.id, "employee"),
               {:ok, emp} <-
                 HR.create_employee(scope, %{
                   "user_id" => user.id,
                   "employee_code" => params["employee_code"],
                   "date_of_joining" => params["date_of_joining"],
                   "date_of_birth" => params["date_of_birth"],
                   "gender" => params["gender"],
                   "pan" => params["pan"],
                   "department_id" => params["department_id"],
                   "designation_id" => params["designation_id"],
                   "manager_id" => params["manager_id"]
                 }) do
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
          "probation_end_date"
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
