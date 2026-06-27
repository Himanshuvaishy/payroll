defmodule Payroll.Attendance do
  @moduledoc """
  Leave types, balances, leave requests, and holidays.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.Employee
  alias Payroll.Attendance.{LeaveType, LeaveRequest, Holiday, AttendanceLog, LeaveBalanceAdjustment}

  # Threshold (minutes past shift start) above which a late check-in
  # auto-marks as half day with no admin review. 180 = 3 hours.
  # Anyone clocking in this late for a normal shift was clearly absent
  # for the first half — and Divya was approving every single one of
  # these as "half day" anyway, so we automate it.
  @auto_half_day_threshold_min 180

  # ----- Leave types -----

  @doc """
  Leave types for the scoped company. Default returns only `active=true`
  rows (suitable for the apply-leave dropdown). Pass `include_archived: true`
  for the admin /admin/leave-policy view which shows archived types too.
  """
  def list_leave_types(%Scope{} = scope, opts \\ []) do
    include_archived = Keyword.get(opts, :include_archived, false)

    base =
      from l in LeaveType,
        where: l.company_id == ^Scope.company_id(scope),
        order_by: [desc: l.active, asc: l.code]

    if include_archived do
      Repo.all(base)
    else
      Repo.all(from l in base, where: l.active == true)
    end
  end

  def upsert_leave_type(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %LeaveType{}
    |> LeaveType.changeset(attrs)
    |> Repo.insert()
  end

  def update_leave_type(%Scope{} = scope, id, attrs) do
    case Repo.get_by(LeaveType, id: id, company_id: Scope.company_id(scope)) do
      nil -> {:error, :not_found}
      lt -> lt |> LeaveType.changeset(stringify(attrs)) |> Repo.update()
    end
  end

  def delete_leave_type(%Scope{} = scope, id) do
    case Repo.get_by(LeaveType, id: id, company_id: Scope.company_id(scope)) do
      nil -> {:error, :not_found}
      lt -> Repo.delete(lt)
    end
  end

  # ----- Holidays -----

  def list_holidays(%Scope{} = scope) do
    from(h in Holiday, where: h.company_id == ^Scope.company_id(scope), order_by: h.date)
    |> Repo.all()
  end

  def add_holiday(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Holiday{}
    |> Holiday.changeset(attrs)
    |> Repo.insert()
  end

  def update_holiday(%Scope{} = scope, id, attrs) do
    case Repo.get_by(Holiday, id: id, company_id: Scope.company_id(scope)) do
      nil -> {:error, :not_found}
      h -> h |> Holiday.changeset(Map.delete(stringify(attrs), "company_id")) |> Repo.update()
    end
  end

  def delete_holiday(%Scope{} = scope, id) do
    case Repo.get_by(Holiday, id: id, company_id: Scope.company_id(scope)) do
      nil -> {:error, :not_found}
      h -> Repo.delete(h)
    end
  end

  # ----- Leave requests -----

  def list_leave_requests(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]
    # Default: exclude only the cron-generated "Auto-marked: no
    # check-in, no leave" rows. Admin-marked absences ("Marked by
    # manager") ARE counted as leaves taken because the admin
    # explicitly chose to attribute the day as leave (user clarified
    # 2026-05-18 — they want admin-mark to count). Pass
    # `include_forced: true` to include cron rows too.
    include_forced? = Keyword.get(opts, :include_forced, false)

    query =
      from(r in LeaveRequest,
        join: e in Employee,
        on: r.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: r.start_date],
        preload: [employee: :user, leave_type: []]
      )

    query = if employee_id, do: from(r in query, where: r.employee_id == ^employee_id), else: query

    query =
      if include_forced? do
        query
      else
        from(r in query,
          where: is_nil(r.reason) or not like(r.reason, "Auto-marked%")
        )
      end

    Repo.all(query)
  end

  @doc """
  Count working days between two dates inclusive, EXCLUDING this
  company's weekly off days (configurable per company, default Sunday)
  AND company holidays. Used by both leave-day calculation and the
  dashboard's working-days arithmetic so they stay in sync.

  Returns a `Decimal` so it fits the leave_request.days field.
  """
  def working_days_between(company_id, %Date{} = from, %Date{} = to) when company_id != nil do
    if Date.compare(from, to) == :gt do
      Decimal.new(0)
    else
      holidays =
        from(h in Holiday,
          where: h.company_id == ^company_id and h.date >= ^from and h.date <= ^to,
          select: h.date
        )
        |> Repo.all()
        |> MapSet.new()

      weekly_off = company_weekly_off_set(company_id)

      count =
        Date.range(from, to)
        |> Enum.count(fn d ->
          not MapSet.member?(weekly_off, Date.day_of_week(d)) and
            not MapSet.member?(holidays, d)
        end)

      Decimal.new(count)
    end
  end

  # Helper — load the company's weekly-off ISO weekdays as a MapSet.
  # Falls back to Sunday-only if the company row is missing (defensive,
  # shouldn't happen) or if the column is nil (legacy rows before the
  # 2026-05-20 migration backfilled the default).
  defp company_weekly_off_set(company_id) do
    case Repo.get(Payroll.Accounts.Company, company_id) do
      %Payroll.Accounts.Company{} = c -> Payroll.Accounts.Company.weekly_off_set(c)
      _ -> MapSet.new([7])
    end
  end

  def working_days_between(_, _, _), do: Decimal.new(0)

  @doc """
  Employee-driven leave withdrawal. Sets the request to "cancelled"
  with the actor recorded as the cancelling employee.

  Rules:
    * Only the employee who owns the request can cancel (admins use
      the existing delete path for hard removal).
    * Status must be "pending" OR "approved" — already rejected /
      cancelled rows can't be cancelled again.
    * start_date must be in the future. Once the leave has started
      (today or earlier), the employee can't unilaterally withdraw —
      they need an admin to mark the day differently.
  """
  def cancel_leave_request(%Scope{} = scope, leave_id, requesting_user_id) do
    case Repo.get(LeaveRequest, leave_id) do
      nil ->
        {:error, :not_found}

      %LeaveRequest{} = r ->
        emp = Repo.get(Payroll.HR.Employee, r.employee_id) |> Repo.preload(:company)

        cond do
          emp == nil or emp.company_id != Scope.company_id(scope) ->
            {:error, :not_found}

          emp.user_id != requesting_user_id ->
            {:error, :forbidden}

          r.status not in ["pending", "approved"] ->
            {:error, {:invalid_status, r.status}}

          not can_employee_withdraw?(r, emp) ->
            {:error, :shift_started}

          true ->
            r
            |> LeaveRequest.changeset(%{"status" => "cancelled"})
            |> Repo.update()
        end
    end
  end

  @doc """
  Returns true iff an employee can self-withdraw the given leave RIGHT
  NOW. Rules:

    * Status must be pending or approved (rejected / cancelled out)
    * If start_date is FUTURE → always allowed
    * If start_date is YESTERDAY or earlier → never allowed (admin only)
    * If start_date is TODAY:
        - Allowed UNTIL the employee's effective shift START time for
          today. After shift start, the leave is mid-consumption and
          only an admin can undo it.
        - The check uses the OVERRIDE-aware effective shift, so a
          morning employee flipped to evening sees the 3 PM cutoff,
          not the 9 AM one.

  Used both by `cancel_leave_request/3` (enforcement) and by the
  list/upcoming endpoints (to surface a `can_withdraw` flag for the
  frontend's Withdraw button visibility).
  """
  def can_employee_withdraw?(%LeaveRequest{} = leave, %Payroll.HR.Employee{} = emp) do
    cond do
      leave.status not in ["pending", "approved"] ->
        false

      Date.compare(leave.start_date, ist_today()) == :gt ->
        # Future leave — always withdrawable up to the day itself.
        true

      Date.compare(leave.start_date, ist_today()) == :lt ->
        # Past leave — admin's problem now.
        false

      true ->
        # start_date == today. Compare current IST time to shift start.
        company = emp.company
        shift_code = Payroll.HR.shift_for_date(emp, ist_today())
        start_str = shift_start_time(company, shift_code)

        case parse_hhmm(start_str) do
          {:ok, start_min} -> ist_now_minutes() < start_min
          _ -> true
        end
    end
  end

  # Resolve the employee's effective shift's `start_time` (HH:MM IST).
  # Prefers the Shifts table (new source of truth) and falls back to
  # the legacy Company.*_start_time columns for the four built-in
  # codes — same fallback chain used in Dashboard.late_after_for_shift.
  defp shift_start_time(nil, _shift), do: "09:00"

  defp shift_start_time(%Payroll.Accounts.Company{} = company, shift) do
    case company && Payroll.Shifts.get_active_shift(company.id, shift) do
      %Payroll.Shifts.Shift{start_time: t} when is_binary(t) and t != "" ->
        t

      _ ->
        case shift do
          "evening" -> company.evening_start_time || "14:00"
          "tech" -> company.tech_start_time || "09:00"
          "ops" -> company.ops_start_time || "09:00"
          _ -> company.morning_start_time || "07:00"
        end
    end
  end

  @doc """
  Admin/owner edit of an existing leave's dates/reason — allowed AFTER
  approval too (e.g. owner shifts an approved leave's start by a day).
  Company-scoped. The changeset skips the not-backdated guard for existing
  rows (id != nil), so any date is allowed. Caller recomputes `days`.
  Updating the row in place reflects everywhere that reads leave_requests
  (lists, ongoing/upcoming, dashboards, payroll).
  """
  def update_leave_request(%Scope{} = scope, leave_id, attrs) do
    case Repo.get(LeaveRequest, leave_id) do
      nil ->
        {:error, :not_found}

      %LeaveRequest{} = r ->
        emp = Repo.get(Payroll.HR.Employee, r.employee_id)

        if emp && emp.company_id == Scope.company_id(scope) do
          r
          |> LeaveRequest.changeset(attrs)
          |> Repo.update()
          |> case do
            {:ok, updated} -> {:ok, Repo.preload(updated, employee: :user, leave_type: [])}
            err -> err
          end
        else
          {:error, :forbidden}
        end
    end
  end

  def create_leave_request(%Scope{} = scope, attrs) do
    attrs =
      attrs
      |> stringify()
      |> recompute_days_from_range(scope)

    # Server-side backstop: "Other" leave type requires a reason.
    # Frontend (web + mobile) also enforces this, but if a request
    # bypasses the UI (direct API call / curl / older mobile build),
    # we still need the data to be useful for admin review.
    #
    # Emergency Leave has its own gate: employee must have a check-in
    # for `start_date` and the date must be today (strict). Mirrors
    # the picker behaviour but the backend is the source of truth
    # (a direct curl POST would otherwise sneak past).
    #
    # Quota check (monthly + annual) is INTENTIONALLY NOT GATED here
    # (2026-06-05 per Himanshu): the eligibility text on web + mobile
    # ("you've used 0 of 0.58 Sick Leave day(s)") is informational
    # only — applying past quota turns excess days into LOP at the
    # admin's discretion. Earlier behaviour rejected the apply with
    # "would exceed your monthly quota", which blocked legitimate
    # cases like a fresh joiner on day 1 wanting to mark sick. The
    # check_monthly_quota/1 helper is kept below so a future toggle
    # can re-enable it (e.g. via a company setting) without
    # re-implementing the math.
    with :ok <- check_other_needs_reason(attrs),
         :ok <- check_emergency_leave_gate(attrs) do
      case %LeaveRequest{} |> LeaveRequest.changeset(attrs) |> Repo.insert() do
        {:ok, r} ->
          r = Repo.preload(r, [employee: :user, leave_type: []])
          maybe_notify_emergency(scope, r)
          {:ok, r}

        err ->
          err
      end
    else
      {:error, :other_needs_reason} ->
        cs =
          %LeaveRequest{}
          |> LeaveRequest.changeset(attrs)
          |> Ecto.Changeset.add_error(
            :reason,
            "is required for 'Other' leave type"
          )

        {:error, %{cs | action: :insert}}

      {:error, :eml_requires_today} ->
        cs =
          %LeaveRequest{}
          |> LeaveRequest.changeset(attrs)
          |> Ecto.Changeset.add_error(
            :start_date,
            "Emergency leave is only available for today. For other dates use 'Other' leave."
          )

        {:error, %{cs | action: :insert}}

      {:error, :eml_requires_checkin} ->
        cs =
          %LeaveRequest{}
          |> LeaveRequest.changeset(attrs)
          |> Ecto.Changeset.add_error(
            :leave_type_id,
            "Emergency leave is only available after you check in for today."
          )

        {:error, %{cs | action: :insert}}

      {:error, %{used: u, quota: q, scope: scope}} ->
        period = if scope == :annual, do: "this financial year", else: "this month"

        cs =
          %LeaveRequest{}
          |> LeaveRequest.changeset(attrs)
          |> Ecto.Changeset.add_error(
            :days,
            "would exceed your #{scope} quota — already #{u} day(s) used #{period}, limit is #{q}"
          )

        {:error, %{cs | action: :insert}}
    end
  end

  # Emergency-leave gate: type must be EML, start_date must be today
  # (IST-anchored operational day), and an attendance_log must exist
  # for (employee, today) with check_in_at not nil. Returns :ok if
  # type is NOT emergency (rule doesn't apply) or all conditions pass.
  defp check_emergency_leave_gate(attrs) do
    type = leave_type_for(attrs)

    if type && type.code == "EML" do
      start_d = parse_date(Map.get(attrs, "start_date"))
      today = operational_today()

      cond do
        is_nil(start_d) ->
          {:error, :eml_requires_today}

        Date.compare(start_d, today) != :eq ->
          {:error, :eml_requires_today}

        true ->
          emp_id = parse_int(Map.get(attrs, "employee_id"))

          if emp_id && checked_in_today?(emp_id, today) do
            :ok
          else
            {:error, :eml_requires_checkin}
          end
      end
    else
      :ok
    end
  end

  @doc """
  Returns true iff the employee has an attendance_log for `date` with a
  non-nil check_in_at. Used by the emergency-leave gate and the
  leave-options endpoint that drives the leave-type picker.
  """
  def checked_in_today?(employee_id, %Date{} = date) when is_integer(employee_id) do
    Repo.exists?(
      from a in AttendanceLog,
        where:
          a.employee_id == ^employee_id and a.work_date == ^date and
            not is_nil(a.check_in_at)
    )
  end

  def checked_in_today?(_, _), do: false

  # Cheap notification fan-out — only fires when the leave that was
  # just inserted is of type EML. Everything else routes through the
  # normal leave_applied notification path (controller-driven).
  defp maybe_notify_emergency(_scope, %LeaveRequest{leave_type: %LeaveType{code: "EML"}} = r) do
    company_id = r.employee && r.employee.company_id

    if company_id do
      Payroll.Notifications.emergency_leave_applied(company_id, %{
        leave_request_id: r.id,
        employee_id: r.employee.id,
        employee_name: r.employee.user && r.employee.user.name,
        start_date: r.start_date,
        end_date: r.end_date,
        days: r.days,
        reason: r.reason
      })
    end

    :ok
  end

  defp maybe_notify_emergency(_, _), do: :ok

  defp leave_type_for(attrs) do
    lt_id = parse_int(Map.get(attrs, "leave_type_id"))
    if lt_id, do: Repo.get(LeaveType, lt_id), else: nil
  end

  defp parse_int(n) when is_integer(n), do: n

  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, ""} -> n
      _ -> nil
    end
  end

  defp parse_int(_), do: nil

  defp parse_date(%Date{} = d), do: d

  defp parse_date(s) when is_binary(s) do
    case Date.from_iso8601(s) do
      {:ok, d} -> d
      _ -> nil
    end
  end

  defp parse_date(_), do: nil

  defp check_other_needs_reason(%{"leave_type_id" => lt_id} = attrs) do
    parsed_lt_id =
      cond do
        is_integer(lt_id) -> lt_id
        is_binary(lt_id) ->
          case Integer.parse(lt_id) do
            {n, ""} -> n
            _ -> nil
          end

        true ->
          nil
      end

    if is_nil(parsed_lt_id) do
      :ok
    else
      case Repo.get(LeaveType, parsed_lt_id) do
        %LeaveType{code: "OTH"} ->
          reason = attrs |> Map.get("reason", "") |> to_string() |> String.trim()
          if String.length(reason) >= 3, do: :ok, else: {:error, :other_needs_reason}

        _ ->
          :ok
      end
    end
  end

  defp check_other_needs_reason(_), do: :ok

  @doc """
  Check whether creating a leave request with the given attrs would exceed the
  employee's monthly quota for that leave type. Returns `:ok` if within limit
  or quota not set, `{:error, %{used, quota}}` otherwise.

  Counts pending+approved leave requests of the same type whose start_date
  falls in the same calendar month as the new request's start_date.
  """
  def check_monthly_quota(%{"employee_id" => emp_id, "leave_type_id" => lt_id, "start_date" => start_date} = attrs) do
    requested_days =
      case attrs["days"] do
        %Decimal{} = d -> d
        n when is_integer(n) -> Decimal.new(n)
        s when is_binary(s) ->
          case Decimal.parse(s) do
            {d, _} -> d
            :error -> Decimal.new(1)
          end
        _ -> Decimal.new(1)
      end

    # Guard: an empty / non-integer leave_type_id used to slip through
    # to Repo.get, where Postgrex raised Ecto.Query.CastError and
    # Phoenix wrapped it as a generic 400. Bail to :ok here; the
    # downstream changeset will surface a clean validate_required
    # error → 422 with `{"errors": {"leave_type_id": ["can't be blank"]}}`.
    parsed_lt_id =
      cond do
        is_integer(lt_id) ->
          lt_id

        is_binary(lt_id) ->
          case Integer.parse(lt_id) do
            {n, ""} -> n
            _ -> nil
          end

        true ->
          nil
      end

    if is_nil(parsed_lt_id) do
      :ok
    else
      do_check_monthly_quota(parsed_lt_id, emp_id, requested_days, start_date)
    end
  end

  defp do_check_monthly_quota(lt_id, emp_id, requested_days, start_date) do
    case Repo.get(LeaveType, lt_id) do
      nil ->
        :ok

      lt ->
        case to_date(start_date) do
          {:ok, sd} ->
            check_monthly(lt, emp_id, requested_days, sd)
            |> case do
              :ok -> check_annual(lt, emp_id, requested_days, sd)
              err -> err
            end

          _ ->
            :ok
        end
    end
  end

  def check_monthly_quota(_), do: :ok

  defp check_monthly(%LeaveType{monthly_quota: nil}, _, _, _), do: :ok

  defp check_monthly(%LeaveType{id: lt_id, monthly_quota: %Decimal{} = quota}, emp_id, requested, sd) do
    {month_start, month_end} = month_bounds(sd)

    used =
      from(r in LeaveRequest,
        where:
          r.employee_id == ^emp_id and
            r.leave_type_id == ^lt_id and
            r.status in ["pending", "approved"] and
            r.start_date >= ^month_start and
            r.start_date <= ^month_end,
        select: coalesce(sum(r.days), 0)
      )
      |> Repo.one()
      |> ensure_decimal()

    if Decimal.compare(Decimal.add(used, requested), quota) == :gt do
      {:error, %{used: used, quota: quota, scope: :monthly}}
    else
      :ok
    end
  end

  defp check_annual(%LeaveType{annual_quota: nil}, _, _, _), do: :ok

  defp check_annual(%LeaveType{annual_quota: %Decimal{} = quota} = lt, emp_id, requested, sd) do
    {y_start, y_end} = financial_year_bounds(sd)

    used =
      from(r in LeaveRequest,
        where:
          r.employee_id == ^emp_id and
            r.leave_type_id == ^lt.id and
            r.status in ["pending", "approved"] and
            r.start_date >= ^y_start and
            r.start_date <= ^y_end,
        select: coalesce(sum(r.days), 0)
      )
      |> Repo.one()
      |> ensure_decimal()

    if Decimal.compare(Decimal.add(used, requested), quota) == :gt do
      {:error, %{used: used, quota: quota, scope: :annual}}
    else
      :ok
    end
  end

  defp financial_year_bounds(%Date{} = d) do
    # Indian financial year: Apr 1 → Mar 31
    if d.month >= 4 do
      {%{d | month: 4, day: 1}, Date.new!(d.year + 1, 3, 31)}
    else
      {Date.new!(d.year - 1, 4, 1), %{d | month: 3, day: 31}}
    end
  end

  defp ensure_decimal(%Decimal{} = d), do: d
  defp ensure_decimal(n) when is_integer(n), do: Decimal.new(n)
  defp ensure_decimal(_), do: Decimal.new(0)

  defp to_date(%Date{} = d), do: {:ok, d}
  defp to_date(s) when is_binary(s), do: Date.from_iso8601(s)
  defp to_date(_), do: :error

  defp month_bounds(%Date{} = d) do
    start = %{d | day: 1}
    last_day = :calendar.last_day_of_the_month(d.year, d.month)
    finish = %{d | day: last_day}
    {start, finish}
  end

  @doc """
  Returns a usage summary per leave type for an employee in the calendar
  month containing `ref_date` (defaults to today).
  """
  def monthly_usage(employee_id, ref_date \\ Date.utc_today()) do
    {month_start, month_end} = month_bounds(ref_date)
    {year_start, year_end} = financial_year_bounds(ref_date)

    types_query =
      from(t in LeaveType,
        join: e in Employee,
        on: e.id == ^employee_id,
        where: t.company_id == e.company_id,
        order_by: t.name
      )

    types = Repo.all(types_query)
    adj = leave_balance_adjustment_sum(employee_id)

    used_month =
      from(r in LeaveRequest,
        where:
          r.employee_id == ^employee_id and
            r.status in ["pending", "approved"] and
            r.start_date >= ^month_start and
            r.start_date <= ^month_end,
        group_by: r.leave_type_id,
        select: {r.leave_type_id, coalesce(sum(r.days), 0)}
      )
      |> Repo.all()
      |> Map.new()

    used_year =
      from(r in LeaveRequest,
        where:
          r.employee_id == ^employee_id and
            r.status in ["pending", "approved"] and
            r.start_date >= ^year_start and
            r.start_date <= ^year_end,
        group_by: r.leave_type_id,
        select: {r.leave_type_id, coalesce(sum(r.days), 0)}
      )
      |> Repo.all()
      |> Map.new()

    Enum.map(types, fn t ->
      %{
        id: t.id,
        name: t.name,
        code: t.code,
        annual_quota: t.annual_quota,
        monthly_quota: t.monthly_quota,
        used_this_month: Map.get(used_month, t.id, Decimal.new(0)),
        used_this_year: Map.get(used_year, t.id, Decimal.new(0)),
        adjustment: Map.get(adj, t.id, Decimal.new(0))
      }
    end)
  end

  # ----- Leave-balance adjustments (owner self-service) -----

  @doc "Sum of manual balance adjustments per leave_type for an employee."
  def leave_balance_adjustment_sum(employee_id) do
    from(a in LeaveBalanceAdjustment,
      where: a.employee_id == ^employee_id,
      group_by: a.leave_type_id,
      select: {a.leave_type_id, coalesce(sum(a.days), 0)}
    )
    |> Repo.all()
    |> Map.new(fn {id, total} -> {id, ensure_decimal(total)} end)
  end

  @doc "Insert a signed leave-balance adjustment (positive grants, negative deducts)."
  def adjust_leave_balance(attrs) do
    %LeaveBalanceAdjustment{}
    |> LeaveBalanceAdjustment.changeset(attrs)
    |> Repo.insert()
  end

  @doc "List an employee's leave-balance adjustments, newest first."
  def list_leave_balance_adjustments(employee_id) do
    from(a in LeaveBalanceAdjustment,
      where: a.employee_id == ^employee_id,
      order_by: [desc: a.inserted_at]
    )
    |> Repo.all()
  end

  def update_leave_status(request_id, status, approver_id) when status in ~w(approved rejected) do
    case Repo.get(LeaveRequest, request_id) do
      nil ->
        {:error, :not_found}

      r ->
        attrs = %{"status" => status, "approver_id" => approver_id}

        # When approving, auto-compute LOP days from monthly quota *unless*
        # the request already has explicit lop_days set (>0).
        attrs =
          if status == "approved" and (r.lop_days == nil or Decimal.compare(r.lop_days || Decimal.new(0), Decimal.new(0)) == :eq) do
            Map.put(attrs, "lop_days", suggested_lop_for(r))
          else
            attrs
          end

        r
        |> LeaveRequest.changeset(attrs)
        |> Repo.update()
    end
  end

  @doc """
  Suggested LOP (Loss-of-Pay) days for a leave request.

  **DISABLED for now (2026-06-22, Himanshu)** — The Salad House has no
  leave policy yet, so no approved leave should be flagged Loss-of-Pay.
  Always returns 0, so approving a leave never stamps `lop_days`. This
  mirrors the `lop_days_in_period/3` short-circuit (payroll already
  deducts nothing for LOP), so the whole LOP concept is inert end-to-end.

  TODO: when a real leave policy exists, restore the quota-based logic
  (see git history of this function) — it counted already-approved days
  for the same employee/leave-type/month and treated the over-quota
  remainder as LOP.
  """
  def suggested_lop_for(%LeaveRequest{} = _r) do
    Decimal.new(0)
  end

  @doc """
  Upsert daily attendance status for an employee. Used by the admin's
  "Mark daily attendance" flow (kitchen-team friendly):
    * status = "present"  → no leave_request (delete any same-day record)
    * status = "absent"   → 1-day approved leave_request (Other)
    * status = "half_day" → 0.5-day approved leave_request (Other)

  Bypasses monthly-quota check (admin override). LOP flag on the leave
  can be set at approval time if the day should be unpaid.
  """
  @doc """
  Owner/admin/HR hard-delete of a day's attendance log(s) for an employee
  — used to clear a WRONG mark (e.g. someone tapped in under the wrong
  name on the shared phone). Removes the attendance_log row(s) for
  (employee, date) so the day is blank/re-markable. Company-scoped. Leaves
  any leave_request untouched (undo an absent-mark by re-marking Present).
  """
  def delete_attendance(%Scope{} = scope, employee_id, %Date{} = date) do
    emp = Repo.get(Payroll.HR.Employee, employee_id)

    if emp && emp.company_id == Scope.company_id(scope) do
      {count, _} =
        from(a in AttendanceLog,
          where: a.employee_id == ^employee_id and a.work_date == ^date
        )
        |> Repo.delete_all()

      {:ok, count}
    else
      {:error, :forbidden}
    end
  end

  @doc """
  Owner/admin/HR correction of a single attendance_log's check-in /
  check-out timestamps. Company-scoped via the row's employee. Powers
  the inline "Edit timing" action on the Recent Attendance table
  (/admin/employees/[id]). `hours` is derived from these timestamps at
  render time, so correcting the times is enough — nothing else to
  recompute. Per Himanshu 2026-06-25.
  """
  def update_attendance_log(%Scope{} = scope, log_id, attrs) do
    case Repo.get(AttendanceLog, log_id) do
      nil ->
        {:error, :not_found}

      %AttendanceLog{} = log ->
        emp = Repo.get(Payroll.HR.Employee, log.employee_id)

        if emp && emp.company_id == Scope.company_id(scope) do
          log
          |> Ecto.Changeset.cast(attrs, [:check_in_at, :check_out_at, :double_shift])
          |> validate_checkout_after_checkin()
          |> Repo.update()
        else
          {:error, :forbidden}
        end
    end
  end

  defp validate_checkout_after_checkin(changeset) do
    ci = Ecto.Changeset.get_field(changeset, :check_in_at)
    co = Ecto.Changeset.get_field(changeset, :check_out_at)

    if ci && co && DateTime.compare(co, ci) != :gt do
      Ecto.Changeset.add_error(changeset, :check_out_at, "must be after check-in")
    else
      changeset
    end
  end

  def mark_daily(%Scope{} = scope, employee_id, %Date{} = date, status, reason, marked_by_employee_id)
      when status in ~w(present absent half_day) do
    employee = Repo.get(Payroll.HR.Employee, employee_id)

    cond do
      is_nil(employee) ->
        {:error, :not_found}

      employee.company_id != Scope.company_id(scope) ->
        {:error, :forbidden}

      true ->
        # Find an existing leave_request for this date (any leave type)
        existing =
          from(r in LeaveRequest,
            where:
              r.employee_id == ^employee_id and r.start_date == ^date and r.end_date == ^date,
            limit: 1
          )
          |> Repo.one()

        # "Other" is the catch-all leave type post-cleanup. CL/EL/LOP
        # were retired — any admin-marked absent/half_day attaches to OTH.
        oth_type =
          Repo.get_by(LeaveType, company_id: Scope.company_id(scope), code: "OTH") ||
            Repo.get_by(LeaveType, company_id: Scope.company_id(scope), code: "SL")

        case status do
          "present" ->
            # Clear any conflicting leave (admin says present overrides leave)
            if existing, do: Repo.delete(existing)

            # Sync attendance_log so the roll-call (which prefers logs over
            # leaves) reflects the admin's choice. Without this, an existing
            # "absent" log would keep winning and the UI would revert on save.
            sync_attendance_log!(employee_id, date, "approved")
            {:ok, :present}

          _ when is_nil(oth_type) ->
            {:error, "No leave types configured for this company"}

          _ ->
            days = if status == "half_day", do: Decimal.new("0.5"), else: Decimal.new(1)
            log_status = if status == "half_day", do: "half_day", else: "absent"

            # Sync the attendance_log first — this is what the roll-call reads.
            sync_attendance_log!(employee_id, date, log_status)

            base_attrs = %{
              "employee_id" => employee_id,
              "leave_type_id" => oth_type.id,
              "start_date" => date,
              "end_date" => date,
              "days" => days,
              "status" => "approved",
              "reason" => reason || "Marked by manager",
              "approver_id" => marked_by_employee_id
            }

            cs = LeaveRequest.changeset(existing || %LeaveRequest{}, base_attrs)

            result =
              if existing,
                do: Repo.update(cs),
                else: Repo.insert(cs)

            with {:ok, r} <- result do
              # Auto-set LOP days based on the rest of the month
              lop = suggested_lop_for(r)

              if Decimal.compare(lop, Decimal.new(0)) == :gt do
                r
                |> LeaveRequest.changeset(%{"lop_days" => lop})
                |> Repo.update()
              else
                {:ok, r}
              end
            end
        end
    end
  end

  # Ensure the attendance_log row for (employee_id, date) carries the given
  # review_status. The roll-call prefers attendance_log over leave_request,
  # so without keeping these in sync, admin-side marks would silently revert
  # on the next reload. Handles three cases:
  #   * no log exists → insert a synthetic one
  #   * one log exists → update its review_status
  #   * multiple logs exist (data drift) → keep the first, delete extras
  defp sync_attendance_log!(employee_id, %Date{} = date, status) do
    logs =
      from(a in AttendanceLog,
        where: a.employee_id == ^employee_id and a.work_date == ^date,
        order_by: [asc: a.id]
      )
      |> Repo.all()

    now = DateTime.utc_now() |> DateTime.truncate(:second)

    case logs do
      [] ->
        check_in =
          NaiveDateTime.new!(date, ~T[04:00:00])
          |> DateTime.from_naive!("Etc/UTC")

        %AttendanceLog{
          employee_id: employee_id,
          work_date: date,
          check_in_at: check_in,
          review_status: status,
          inserted_at: now,
          updated_at: now
        }
        |> Repo.insert!()

      [keep | extras] ->
        Enum.each(extras, &Repo.delete!/1)

        if keep.review_status != status do
          keep
          |> Ecto.Changeset.change(review_status: status, updated_at: now)
          |> Repo.update!()
        end
    end

    :ok
  end

  @doc """
  Returns one row per employee with their attendance status for the given date.

  Real status — no defaults. Resolution priority:
    1. attendance_log exists → use review_status (approved/half_day/absent/pending)
    2. leave_request covers the date → "leave" (full or half)
    3. nothing → "no_record" (NOT "present")

  Employees who joined AFTER `date` are excluded from the list.
  """
  def daily_roll_call(%Scope{} = scope, %Date{} = date) do
    company_id = Scope.company_id(scope)

    # Sort alphabetically by name within each shift — easier for the
    # admin to find someone in the per-team column.
    #
    # IMPORTANT: owners are EXCLUDED from the roll-call. They're not
    # supposed to clock in / mark attendance — they're admin observers
    # only. Divya (OWNER-DIVYA, user 19) is the prompting case: she's
    # owner of Salad House, also tagged in Ops team for organisational
    # grouping, but the daily attendance grid shouldn't track her or
    # auto-mark her absent at end of day. Same rule applies to any
    # future co-owner. HR / admin / manager / employee roles still
    # appear (Om as HR shows up normally).
    employees =
      from(e in Payroll.HR.Employee,
        left_join: u in assoc(e, :user),
        join: m in Payroll.Accounts.Membership,
          on: m.user_id == e.user_id and m.company_id == ^company_id,
        where:
          e.company_id == ^company_id and e.status == "active" and
            (is_nil(e.date_of_joining) or e.date_of_joining <= ^date) and
            m.role != "owner" and m.active == true and
            # Kiosk-mode users are device accounts (shared phone at the
            # entrance) — they shouldn't appear in the daily attendance
            # roll-call, the kiosk-mode picker, or any other employee
            # roster view. See HR.list_employees/1 for the same filter.
            (is_nil(u.id) or u.kiosk_mode == false),
        preload: [:user],
        order_by: [
          asc: e.shift,
          asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
        ]
      )
      |> Repo.all()

    leaves =
      from(r in LeaveRequest,
        join: e in Payroll.HR.Employee,
        on: r.employee_id == e.id,
        where:
          e.company_id == ^company_id and r.start_date <= ^date and r.end_date >= ^date and
            r.status in ["pending", "approved"],
        preload: [:leave_type]
      )
      |> Repo.all()
      |> Map.new(fn r -> {r.employee_id, r} end)

    logs =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where: e.company_id == ^company_id and l.work_date == ^date,
        order_by: [desc: l.check_in_at]
      )
      |> Repo.all()
      |> Map.new(fn l -> {l.employee_id, l} end)

    # Per-day shift overrides — if admin flipped someone from morning
    # to evening for this specific date, surface the effective shift
    # in the response so the UI buckets them under the right section.
    # The employee's default `shift` is still returned as
    # `default_shift` so the UI can show "moved from morning today".
    overrides_for_day = Payroll.HR.shift_overrides_for_date(company_id, date)

    Enum.map(employees, fn e ->
      l = Map.get(logs, e.id)
      r = Map.get(leaves, e.id)
      effective_shift = Map.get(overrides_for_day, e.id, e.shift)

      {status, source} =
        cond do
          # 1. Attendance log is authoritative
          l && l.review_status == "approved" -> {"present", "log"}
          l && l.review_status == "half_day" -> {"half_day", "log"}
          # Admin-absent + approved leave on the same date → the leave
          # wins. Without this short-circuit, the grid showed "❌
          # Absent (log)" for Himanshu 2026-06-05 even though OTH leave
          # was approved for that day. The leave branch below (line
          # 1005) would have rendered "absent (leave)" but the log
          # branch fires first. Half-day leave still renders as half.
          l && l.review_status == "absent" && r && r.status == "approved" &&
              Decimal.compare(r.days || Decimal.new(0), Decimal.new("0.5")) == :eq ->
            {"half_day", "leave"}

          l && l.review_status == "absent" && r && r.status == "approved" ->
            {"absent", "leave"}

          l && l.review_status == "absent" -> {"absent", "log"}
          l && l.review_status == "pending" -> {"pending_review", "log"}

          # 2. Leave request — distinguish PENDING from APPROVED.
          #    Pending: leave is filed but not yet approved by admin.
          #    The grid should NOT show "Absent" for these — that
          #    misled Divya into thinking Atul was a no-show when his
          #    leave was just waiting on her decision. He could still
          #    check in for his evening shift; the leave will get
          #    approved or rejected later.
          r && r.status == "pending" &&
              Decimal.compare(r.days || Decimal.new(0), Decimal.new("0.5")) == :eq ->
            {"pending_half_leave", "leave"}

          r && r.status == "pending" ->
            {"pending_leave", "leave"}

          r && Decimal.compare(r.days || Decimal.new(0), Decimal.new("0.5")) == :eq ->
            {"half_day", "leave"}

          r ->
            {"absent", "leave"}

          # 3. No record
          true ->
            {"no_record", "none"}
        end

      %{
        employee_id: e.id,
        name: e.user && e.user.name,
        employee_code: e.employee_code,
        # `shift` is the EFFECTIVE shift for this date (after applying
        # any override). The UI buckets employees on this field. The
        # permanent default is returned as `default_shift` so the UI
        # can show "Moved to evening (default morning)" when the two
        # differ.
        shift: effective_shift,
        default_shift: e.shift,
        shift_overridden: effective_shift != e.shift,
        status: status,
        source: source,
        reason: (r && r.reason) || (l && l.late_reason),
        leave_request_id: r && r.id,
        attendance_log_id: l && l.id,
        check_in_at: l && l.check_in_at,
        check_out_at: l && l.check_out_at,
        days: r && r.days,
        lop_days: r && r.lop_days,
        check_in_selfie_url: l && l.check_in_selfie_path,
        # Real wall-clock moment the row was inserted. For admin-marked
        # rows (no selfie) this is the only honest time we have — the
        # `check_in_at` stored on those rows is a synthetic 04:00 UTC
        # placeholder. UI renders "admin-marked · 11:14 AM" using this
        # field so Divya knows when she clicked "Mark Present".
        log_inserted_at: l && l.inserted_at,
        # GPS coordinates from the selfie check-in, so admin can see where
        # the employee actually was when they clocked in.
        check_in_latitude: l && l.check_in_latitude,
        check_in_longitude: l && l.check_in_longitude
      }
    end)
  end

  @doc """
  Total LOP days for an employee in the given period.
  Used by pay-run generation to deduct money for over-quota leave.

  **DISABLED for now per Divya** — The Salad House doesn't have a
  defined leave policy yet, so absences/leaves should NOT reduce
  salary. We force-return Decimal 0 so the pay run never deducts
  anything for absence. The leave_request rows still get created and
  visible everywhere else (dashboard, /absences API, daily roll-call);
  only the salary side is short-circuited.

  TODO: when the company sets up an actual leave policy (X paid
  leaves/month, Y casual leaves/year), remove this short-circuit and
  let the original query run.
  """
  def lop_days_in_period(_employee_id, %Date{} = _period_start, %Date{} = _period_end) do
    Decimal.new(0)
  end

  @doc """
  Total approved-leave days (regardless of LOP) for an employee in a period.
  """
  def leave_days_in_period(employee_id, %Date{} = period_start, %Date{} = period_end) do
    from(r in LeaveRequest,
      where:
        r.employee_id == ^employee_id and
          r.status == "approved" and
          r.start_date >= ^period_start and
          r.start_date <= ^period_end,
      select: coalesce(sum(r.days), 0)
    )
    |> Repo.one()
    |> ensure_decimal()
  end

  # ----- Attendance logs (check-in/out) -----

  @doc """
  Find the active (not yet checked out) log for the employee.

  Used to be scoped to `work_date == today_utc` which broke late-
  night checkouts: an evening-shift cook tapping Check Out at 6 AM
  next morning hit the UTC-midnight cliff and got
  `:not_checked_in`. Now we look for any open log in the last 48
  hours (covers all shifts including the Kitchen PM that wraps past
  midnight) and pick the most recent. The auto-checkout cron is
  what eventually closes anything older than that window, so the
  48h cap just prevents resurrecting an ancient orphan.
  """
  def active_log(employee_id) do
    cutoff = DateTime.utc_now() |> DateTime.add(-48 * 3600, :second)

    # Exclude synthetic admin-marked-absent rows (review_status="absent",
    # no real check-in selfie/location). They're admin markers, not real
    # sessions — without this filter, admin marking an employee absent
    # today made their personal phone think they were "checked in" and
    # offer the Check Out button, which then hit the
    # kitchen_must_use_kiosk wall when tapped (Divya 2026-06-03 repro).
    from(l in AttendanceLog,
      where:
        l.employee_id == ^employee_id and is_nil(l.check_out_at) and
          l.check_in_at >= ^cutoff and l.review_status != "absent",
      order_by: [desc: l.check_in_at],
      limit: 1
    )
    |> Repo.one()
  end

  def list_logs(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]
    limit = opts[:limit] || 30

    query =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: l.check_in_at],
        limit: ^limit,
        preload: [:employee]
      )

    query = if employee_id, do: from(l in query, where: l.employee_id == ^employee_id), else: query
    query = if opts[:from], do: from(l in query, where: l.work_date >= ^opts[:from]), else: query
    query = if opts[:to], do: from(l in query, where: l.work_date <= ^opts[:to]), else: query
    Repo.all(query)
  end

  def check_in(employee_id, attrs \\ %{}) do
    case active_log(employee_id) do
      %AttendanceLog{} = existing ->
        today = ist_today()

        cond do
          # A stale open log from a PREVIOUS operational day shouldn't
          # block today's check-in. This happens when an employee forgot
          # to tap out yesterday and the auto-checkout cron — disabled
          # 2026-05-27 per Shashank — is no longer back-stamping a close.
          # Without this guard, active_log/1 (which scans the last 48h)
          # returns yesterday's still-open log and we'd reject today's
          # check-in as :already_checked_in. The check-OUT path still
          # calls active_log/1 unchanged, so late-night kitchen-evening
          # shifts (15:00–23:59 IST → next-morning UTC tap-out, same
          # work_date) keep working.
          existing.work_date && Date.compare(existing.work_date, today) == :lt ->
            check_in_fresh(employee_id, attrs)

          # Admin accidentally marked the employee absent / half-day
          # via /admin/daily-attendance, but the employee actually
          # shows up. Let their real check-in override the admin's
          # synthetic log — exactly the "shift changed morning →
          # evening, mam marked absent in error" repro from
          # 2026-06-02. Detected by the synthetic 04:00 UTC marker
          # time used in sync_attendance_log!/3 (no real check-in
          # lands at exactly 00:00:00 IST + 09:30 in UTC), combined
          # with the absent/half_day review status. Clearing the
          # synthetic log + the matching "Marked by manager"
          # leave_request returns the day to a clean slate so the
          # fresh check-in below records the real timestamp.
          existing.review_status in ["absent", "half_day"] and
              synthetic_admin_mark?(existing) ->
            clear_synthetic_admin_mark!(existing)
            check_in_fresh(employee_id, attrs)

          true ->
            {:error, {:already_checked_in, existing}}
        end

      nil ->
        check_in_fresh(employee_id, attrs)
    end
  end

  # True iff `log` looks like a synthetic admin-marked-absent row
  # (inserted by sync_attendance_log!/3 when admin marks daily). Those
  # use a hard-coded 04:00:00 UTC check_in_at (= 09:30 IST) so we can
  # tell them apart from any real check-in timestamp.
  defp synthetic_admin_mark?(%AttendanceLog{check_in_at: %DateTime{} = t}) do
    t.hour == 4 and t.minute == 0 and t.second == 0
  end

  defp synthetic_admin_mark?(_), do: false

  # Drop the synthetic absent/half_day log + the matching admin-created
  # leave_request for the same date. The matching leave is identified
  # by employee_id, exact work_date span, and status=approved — the
  # mark_daily flow always produces a one-day approved leave keyed to
  # the synthetic log. Reason text isn't part of the match (admin may
  # have edited it after the auto-create).
  defp clear_synthetic_admin_mark!(%AttendanceLog{employee_id: eid, work_date: d} = log) do
    Repo.delete!(log)

    from(r in LeaveRequest,
      where:
        r.employee_id == ^eid and r.start_date == ^d and r.end_date == ^d and
          r.status == "approved"
    )
    |> Repo.delete_all()

    :ok
  end

  # Shared "no active session — proceed to check-in" path. Used both
  # when active_log/1 returns nil and when it returns a stale log from
  # a previous operational day (see check_in/2 comment).
  defp check_in_fresh(employee_id, attrs) do
    # Auto-shift detection — BEFORE the window check / late-stamp.
    # If the employee's permanent shift is Evening but they're tapping
    # at 06:50, we upsert a shift_overrides row to Morning. Every
    # downstream call (check_attendance_window, late_after stamp,
    # auto-checkout, snapshot SMS, dashboard, admin grid) routes
    # through Payroll.HR.shift_for_date/2, so this single decision
    # cascades through the whole system. See
    # Payroll.HR.maybe_auto_assign_shift/3 for the decision matrix —
    # in particular, an existing manual override (admin-set or event
    # shift) always wins.
    _ = maybe_auto_assign_shift_for_today(employee_id)

    # Block a SECOND check-in on the same operational day. Once
    # the employee has checked out today, the day is sealed —
    # they can't start a new session and inflate hours, and the
    # attendance grid stays one-row-per-day-per-employee. If they
    # genuinely need to come back, admin can manually adjust.
    case completed_log_for_today(employee_id) do
      %AttendanceLog{} = completed ->
        {:error, {:already_completed_today, completed}}

      nil ->
        do_check_in_after_window(employee_id, attrs)
    end
  end

  defp maybe_auto_assign_shift_for_today(employee_id) do
    case Repo.get(Employee, employee_id) do
      %Employee{} = emp ->
        Payroll.HR.maybe_auto_assign_shift(emp, ist_today(), current_ist_minutes())

      _ ->
        {:keep, :no_employee}
    end
  end

  # Current IST clock as minutes since 00:00. IST = UTC + 5h30m.
  defp current_ist_minutes do
    ist =
      DateTime.utc_now()
      |> DateTime.add(19_800, :second)

    ist.hour * 60 + ist.minute
  end

  defp do_check_in_after_window(employee_id, attrs) do
    attrs_str = stringify(attrs)
    late_reason = attrs_str["late_reason"] |> to_string() |> String.trim()

    case check_attendance_window(employee_id) do
      :ok ->
        do_insert_check_in(employee_id, attrs_str, "approved", nil)

      {:error, {:too_early, _}} ->
        # Per Divya — early check-ins are NOT blocked any more. If
        # someone scheduled for 09:00 arrives at 08:30 (e.g. kitchen
        # prep), they can still mark attendance. Counted as a
        # normal approved day; no reason required.
        do_insert_check_in(employee_id, attrs_str, "approved", nil)

      {:error, {:window_closed, start_str, _}} ->
        cond do
          late_reason == "" ->
            # Tell client to ask employee for a reason and resubmit.
            {:error, :needs_reason}

          minutes_after_shift_start(start_str) >= @auto_half_day_threshold_min ->
            # 3+ hours past shift start → no point asking admin to
            # decide. Auto-mark as HALF DAY: the employee gets paid
            # for the half they worked, the late_reason is preserved
            # for audit, and the row skips the pending review queue.
            do_insert_check_in(employee_id, attrs_str, "half_day", late_reason)

          true ->
            # Late check-in WITH reason but within the 3-hour
            # window → still pending admin review (admin decides
            # full / half / absent).
            do_insert_check_in(employee_id, attrs_str, "pending", late_reason)
        end

      {:error, _} = err ->
        err
    end
  end

  # Silently cancels any PENDING leave_request the employee filed
  # that covers today's operational date. Called from
  # do_insert_check_in so showing up = leave auto-resolves.
  #
  # Each cancellation gets a note baked into the `reason` field so
  # admin can see the audit trail later: "[auto-cancelled: employee
  # checked in on this day]" appended after the original reason.
  #
  # Approved leaves are NOT touched — admin already decided those,
  # and if the employee shows up anyway it's an edge case for admin
  # to resolve.
  defp auto_cancel_pending_leaves_for_today(employee_id) do
    today = operational_today()
    stamp = DateTime.utc_now() |> DateTime.truncate(:second) |> DateTime.to_iso8601()

    pending =
      Repo.all(
        from r in LeaveRequest,
          where:
            r.employee_id == ^employee_id and r.status == "pending" and
              r.start_date <= ^today and r.end_date >= ^today
      )

    Enum.each(pending, fn r ->
      new_reason =
        case r.reason do
          nil -> "[auto-cancelled: employee checked in on this day · #{stamp}]"
          existing -> existing <> "\n[auto-cancelled: employee checked in on this day · #{stamp}]"
        end

      r
      |> LeaveRequest.changeset(%{"status" => "cancelled", "reason" => new_reason})
      |> Repo.update()
    end)

    :ok
  end

  # Returns the (most recent) attendance log for the employee on
  # today's operational date that has check_out_at set — i.e. the day
  # is already closed. Used by check_in/2 to block a SECOND check-in.
  defp completed_log_for_today(employee_id) do
    today = operational_today()

    Repo.one(
      from a in AttendanceLog,
        where:
          a.employee_id == ^employee_id and a.work_date == ^today and
            not is_nil(a.check_out_at),
        order_by: [desc: a.check_in_at],
        limit: 1
    )
  end

  defp do_insert_check_in(employee_id, attrs_str, status, reason) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    # Auto-cancel any PENDING leave the employee filed for today.
    # Rationale: showing up to work and being on leave are mutually
    # exclusive. Once the employee physically checks in, the pending
    # leave is moot — silently cancel it, leave the audit note, and
    # don't bother the admin with a manual reject step.
    #
    # NOTE: We only cancel PENDING leaves. APPROVED leaves stay put
    # because admin already made a decision — if the employee shows
    # up anyway, admin can decide what to do (rare edge case).
    auto_cancel_pending_leaves_for_today(employee_id)

    # Freeze the cutoff time that was in effect at check-in so the
    # late report / dashboard can't be flipped by later shifts-table
    # edits or by the event-shift override moving timings around.
    # See migration 20260529100000_add_late_after_at_check_in_to_attendance_logs.
    late_after_at_check_in = effective_late_after_for_today(employee_id)

    # work_date follows the OPERATIONAL day (3 AM IST cutoff), not
    # the calendar date or UTC date. Rationale: kitchen evening shift
    # runs 3 PM → 12 AM, but staff often check out at 12:15-12:45 AM
    # — that's still "yesterday's" work day for ops purposes. We
    # treat anything before 03:00 IST as belonging to the previous
    # calendar day so payroll, auto-checkout, and snapshots all
    # reference one coherent "work date" for the same shift session.
    full_attrs =
      attrs_str
      |> Map.merge(%{
        "employee_id" => employee_id,
        "check_in_at" => now,
        "work_date" => operational_today(),
        "review_status" => status,
        "late_reason" => reason,
        "late_after_at_check_in" => late_after_at_check_in
      })

    %AttendanceLog{}
    |> AttendanceLog.check_in_changeset(full_attrs)
    |> Repo.insert()
  end

  # Resolve the effective shift's late_after_time for the given employee
  # AS OF NOW (uses the per-day override if one exists for today, else
  # the employee's default shift). Returned as the HH:MM string we
  # stamp onto the attendance log. Nil if anything's missing — the
  # log just stores nil and downstream code falls back to the live
  # cutoff for that row alone.
  defp effective_late_after_for_today(employee_id) do
    case Repo.get(Payroll.HR.Employee, employee_id) |> Repo.preload(:company) do
      nil ->
        nil

      %Payroll.HR.Employee{company: nil} ->
        nil

      %Payroll.HR.Employee{company: company} = employee ->
        shift = Payroll.HR.shift_for_date(employee, ist_today())
        {_start, late_after} = window_for_shift(company, shift)
        if is_binary(late_after) and late_after != "", do: late_after, else: nil
    end
  end

  @doc """
  Verify that current IST time is within the employee's shift attendance
  window: [shift_start_time, shift_late_after_time]. Outside this window
  returns {:error, :too_early} or {:error, :window_closed}.
  """
  def check_attendance_window(employee_id) do
    employee = Repo.get(Payroll.HR.Employee, employee_id) |> Repo.preload(:company)

    case employee do
      nil ->
        {:error, :not_found}

      %Payroll.HR.Employee{company: nil} ->
        :ok

      %Payroll.HR.Employee{company: company} = employee ->
        today = ist_today()

        # CRITICAL: use the EFFECTIVE shift for today, not the default
        # `employee.shift`. Per-day shift_overrides table can flip
        # someone from morning → evening (or any shift) for a single
        # date, and the window math MUST honour that. Without this, an
        # employee moved to evening shows up as "late" the moment they
        # try to check in past their default shift's window — which is
        # what bit Chirag on 2026-05-19.
        shift = Payroll.HR.shift_for_date(employee, today)

        cond do
          # Weekly off (default Sunday, configurable per company via
          # Company.weekly_off_days). Matches the working-days
          # calculation elsewhere in the codebase.
          Payroll.Accounts.Company.weekly_off?(company, today) ->
            {:error, :weekly_off}

          # Company-specific holidays from the holidays table.
          company_holiday_on?(company.id, today) ->
            {:error, :company_holiday}

          true ->
            {start_str, late_str} = window_for_shift(company, shift)

            with {:ok, start_min} <- parse_hhmm(start_str),
                 {:ok, late_min} <- parse_hhmm(late_str) do
              now_min = ist_now_minutes()

              cond do
                now_min < start_min -> {:error, {:too_early, start_str}}
                now_min > late_min -> {:error, {:window_closed, start_str, late_str}}
                true -> :ok
              end
            else
              _ -> :ok
            end
        end
    end
  end

  defp company_holiday_on?(company_id, %Date{} = date) do
    Repo.exists?(
      from h in Holiday,
        where: h.company_id == ^company_id and h.date == ^date
    )
  end

  defp ist_today do
    utc = DateTime.utc_now()
    DateTime.add(utc, 5 * 3600 + 30 * 60, :second) |> DateTime.to_date()
  end

  # Operational day for kitchen ops — same as the IST calendar date
  # EXCEPT between 00:00 and 03:00 IST, where it returns yesterday.
  # Why: evening shift (3 PM → 12 AM) sometimes spills past midnight
  # for check-out, and the auto-checkout cron may close an evening
  # shift between 12 AM and 3 AM. We want all of these events to
  # share the same `work_date` as the shift that started yesterday
  # afternoon, so payroll / reports / snapshots reference one
  # coherent "work day" per shift session.
  defp operational_today do
    utc = DateTime.utc_now()
    ist = DateTime.add(utc, 5 * 3600 + 30 * 60, :second)

    if ist.hour < 3 do
      Date.add(DateTime.to_date(ist), -1)
    else
      DateTime.to_date(ist)
    end
  end

  # Resolve the {start, late_after} window for a shift code. Primary
  # source is the shifts table (admin-editable). For the four legacy
  # codes we still fall through to the Company.*_start_time columns,
  # which lets late-arrival detection keep working if the shift row
  # is somehow missing.
  defp window_for_shift(company, code) do
    case company && Payroll.Shifts.get_active_shift(company.id, code) do
      %Payroll.Shifts.Shift{start_time: s, late_after_time: l}
      when is_binary(s) and is_binary(l) and s != "" and l != "" ->
        {s, l}

      _ ->
        legacy_window_for_shift(company, code)
    end
  end

  defp legacy_window_for_shift(company, "evening") do
    {company.evening_start_time || "15:00", company.evening_late_after_time || "15:15"}
  end

  defp legacy_window_for_shift(company, "tech") do
    {company.tech_start_time || "09:00", company.tech_late_after_time || "09:15"}
  end

  defp legacy_window_for_shift(company, "ops") do
    {company.ops_start_time || "09:00", company.ops_late_after_time || "09:15"}
  end

  defp legacy_window_for_shift(company, _) do
    {company.morning_start_time || "07:00", company.morning_late_after_time || "07:15"}
  end

  defp parse_hhmm(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m | _] ->
        with {hh, _} <- Integer.parse(h),
             {mm, _} <- Integer.parse(m) do
          {:ok, hh * 60 + mm}
        else
          _ -> :error
        end

      _ ->
        :error
    end
  end

  defp parse_hhmm(_), do: :error

  defp ist_now_minutes do
    # IST = UTC + 5:30
    utc = DateTime.utc_now()
    total_min = utc.hour * 60 + utc.minute + 5 * 60 + 30
    rem(total_min, 24 * 60)
  end

  # Minutes from the given shift start time (HH:MM IST) to current
  # IST clock. Negative numbers (clocking in BEFORE shift) clamp to 0
  # so the auto-half-day threshold can never be triggered for an
  # early-bird check-in. Returns 0 if the string is malformed.
  defp minutes_after_shift_start(start_str) when is_binary(start_str) do
    case parse_hhmm(start_str) do
      {:ok, start_min} ->
        diff = ist_now_minutes() - start_min
        if diff < 0, do: 0, else: diff

      _ ->
        0
    end
  end

  defp minutes_after_shift_start(_), do: 0

  # Minimum hours an employee must work before they're allowed to
  # check out without justifying themselves. Everyone is on a 9-hour
  # shift; the 1-hour buffer covers the lunch break + minor early
  # departures without nagging. Sub-8-hour checkouts require a
  # mandatory free-text reason that's stored on the log AND surfaced
  # to admins via SMS + push.
  @min_work_hours 8

  def check_out(employee_id, attrs \\ %{}) do
    case active_log(employee_id) do
      nil ->
        # Block FRESH check-outs on weekly offs / holidays. We still
        # let employees CLOSE an active session that opened on a
        # working day (the `%AttendanceLog{}` branch below), because
        # carrying over past midnight into Sunday morning is a real
        # edge case for late-night shifts — but they can't START a
        # new attendance day on an off-day.
        case check_off_day(employee_id) do
          :ok -> {:error, :not_checked_in}
          {:error, _} = err -> err
        end

      %AttendanceLog{} = log ->
        now = DateTime.utc_now() |> DateTime.truncate(:second)
        attrs_str = stringify(attrs)
        enforce_gate? = Map.get(attrs_str, "enforce_early_checkout_gate", true) == true
        hours_worked = hours_between(log.check_in_at, now)
        supplied_reason = trimmed_reason(attrs_str["early_checkout_reason"])

        cond do
          # Admin-on-behalf or cron path explicitly opts out of the
          # gate. Skip straight to the changeset (no reason required).
          not enforce_gate? ->
            do_check_out(log, attrs_str, now, hours_worked)

          # Worked at least the minimum — normal checkout, no reason
          # needed even if the client sent one (we still persist it
          # if so, to keep the value source-of-truth on the row).
          hours_worked >= @min_work_hours ->
            do_check_out(log, attrs_str, now, hours_worked)

          # Sub-minimum AND no reason supplied → tell the client to
          # collect one. The client will re-submit the same check-out
          # with early_checkout_reason filled in.
          is_nil(supplied_reason) ->
            {:error, {:early_checkout_reason_required,
              %{hours_worked: hours_worked, required_hours: @min_work_hours}}}

          # Sub-minimum WITH a reason → checkout proceeds. Reason is
          # persisted on the row + an admin notification fires from
          # the caller (see do_check_out's post-write hook).
          true ->
            do_check_out(log, attrs_str, now, hours_worked)
        end
    end
  end

  # Single-source the actual UPDATE so the three branches above don't
  # diverge. Strips the gate-control key, stamps check_out_at + the
  # frozen hours-worked decimal, then fires the admin alert if this is
  # an early checkout that's persisting.
  defp do_check_out(%AttendanceLog{} = log, attrs_str, %DateTime{} = now, hours_worked) do
    full_attrs =
      attrs_str
      |> Map.delete("enforce_early_checkout_gate")
      |> Map.put("check_out_at", now)
      |> maybe_stamp_early_hours(hours_worked)

    case log |> AttendanceLog.check_out_changeset(full_attrs) |> Repo.update() do
      {:ok, updated} = ok ->
        maybe_notify_admins_of_early_checkout(updated, hours_worked)
        ok

      err ->
        err
    end
  end

  # Only stamp early_checkout_hours when this IS an early checkout AND
  # the caller supplied a reason. We don't want to set the column on
  # a normal 8.5h checkout — keeping it nil for the on-time path makes
  # SQL queries that filter "WHERE early_checkout_hours IS NOT NULL"
  # do the right thing without false positives.
  defp maybe_stamp_early_hours(attrs, hours_worked) when hours_worked < @min_work_hours do
    case trimmed_reason(attrs["early_checkout_reason"]) do
      nil ->
        attrs

      _reason ->
        Map.put(attrs, "early_checkout_hours", Decimal.from_float(Float.round(hours_worked, 2)))
    end
  end

  defp maybe_stamp_early_hours(attrs, _hours), do: attrs

  # Fan out a notification when an early checkout actually persists.
  # In-app + branded SMS to all owner/admin via the existing
  # Payroll.Notifications.early_checkout fan-out. Best-effort: any
  # exception inside the Task is swallowed so a flaky Twilio doesn't
  # roll back the check-out the employee just performed.
  defp maybe_notify_admins_of_early_checkout(%AttendanceLog{} = log, hours_worked)
       when hours_worked < @min_work_hours do
    if is_binary(log.early_checkout_reason) and String.trim(log.early_checkout_reason) != "" do
      Task.start(fn ->
        try do
          employee = Repo.get(Payroll.HR.Employee, log.employee_id) |> Repo.preload(:user)

          name =
            (employee && employee.user && employee.user.name) ||
              (employee && employee.employee_code) ||
              "An employee"

          Payroll.Notifications.early_checkout(employee.company_id, %{
            employee_id: log.employee_id,
            employee_name: name,
            attendance_log_id: log.id,
            hours_worked: hours_worked,
            required_hours: @min_work_hours,
            reason: log.early_checkout_reason,
            check_out_at: log.check_out_at
          })
        rescue
          _ -> :ok
        end
      end)
    end

    :ok
  end

  defp maybe_notify_admins_of_early_checkout(_, _), do: :ok

  # Hours (fractional) between two UTC datetimes. Returns 0.0 when
  # either side is nil/non-datetime so the caller never has to guard.
  defp hours_between(%DateTime{} = from, %DateTime{} = to) do
    DateTime.diff(to, from, :second) / 3600.0
  end

  defp hours_between(_, _), do: 0.0

  @doc """
  Admin-forced checkout. Stamps check_out_at on the open log for the
  given employee_id + work_date (defaults to IST today). Used when
  the employee forgot to tap out on their own and the owner wants
  to close their attendance retroactively from /admin/attendance.

  Bypasses every personal-checkout guard:
    * No selfie required (this isn't the employee on their phone)
    * No GPS required
    * No 8-hour minimum gate (admin authority)

  Returns:
    * {:ok, %AttendanceLog{}} — checked out successfully
    * {:error, :not_checked_in} — no open log on this date
    * {:error, :already_checked_out} — log already has check_out_at
    * {:error, changeset} — schema validation failure

  Per Divya 2026-06-08 — Ravi finished his kitchen shift but forgot
  to tap out on the shared phone; without this, the only options
  were (a) wait for the auto-checkout cron at 6pm, or (b) edit the
  DB directly. Neither is acceptable.
  """
  def emergency_checkout(employee_id, opts \\ []) do
    date = Keyword.get(opts, :work_date) || ist_today()

    checkout_at =
      Keyword.get(opts, :check_out_at) ||
        DateTime.utc_now() |> DateTime.truncate(:second)

    reason =
      case Keyword.get(opts, :reason) do
        s when is_binary(s) and s != "" -> s
        _ -> "Admin marked checkout — employee forgot to tap out"
      end

    log =
      from(l in AttendanceLog,
        where: l.employee_id == ^employee_id and l.work_date == ^date,
        order_by: [desc: l.check_in_at],
        limit: 1
      )
      |> Repo.one()

    cond do
      is_nil(log) ->
        {:error, :not_checked_in}

      not is_nil(log.check_out_at) ->
        {:error, :already_checked_out}

      is_nil(log.check_in_at) ->
        # Admin-marked-absent placeholder rows have no check_in_at —
        # can't "check out" something that never started.
        {:error, :not_checked_in}

      true ->
        # Direct schema change so we skip the public
        # check_out_changeset's selfie/GPS required-fields validation.
        # Append the audit note onto whatever the existing note had
        # AND stash the reason in its own column so the attendance
        # history table can render a dedicated "🆘 closed by admin"
        # chip without parsing the note string.
        #
        # day_status decides how this row counts for payroll:
        #   "full" / nil  → review_status = "approved" (counts full day)
        #   "half"        → review_status = "half_day"
        #   "absent"      → review_status = "absent" (doesn't count)
        # Per Himanshu 2026-06-08 — admin needs to judge whether a
        # forgot-to-tap-out day should still pay full, half, or none.
        day_status = Keyword.get(opts, :day_status)

        review_status =
          case day_status do
            "half" -> "half_day"
            "absent" -> "absent"
            _ -> "approved"
          end

        attrs = %{
          check_out_at: checkout_at,
          emergency_checkout_reason: reason,
          review_status: review_status,
          note: append_note(log.note, "🆘 Emergency checkout by admin · #{reason}")
        }

        log |> Ecto.Changeset.change(attrs) |> Repo.update()
    end
  end

  defp append_note(nil, addition), do: addition
  defp append_note("", addition), do: addition
  defp append_note(existing, addition) when is_binary(existing), do: existing <> " | " <> addition

  defp trimmed_reason(s) when is_binary(s) do
    t = String.trim(s)
    if String.length(t) >= 3, do: t, else: nil
  end

  defp trimmed_reason(_), do: nil

  # Lightweight day-only guard (no shift-window) for check_out where we
  # only care that today isn't a weekly off / company holiday.
  defp check_off_day(employee_id) do
    employee = Repo.get(Payroll.HR.Employee, employee_id) |> Repo.preload(:company)

    case employee do
      %Payroll.HR.Employee{company: %Payroll.Accounts.Company{id: company_id} = company} ->
        today = ist_today()

        cond do
          Payroll.Accounts.Company.weekly_off?(company, today) -> {:error, :weekly_off}
          company_holiday_on?(company_id, today) -> {:error, :company_holiday}
          true -> :ok
        end

      _ ->
        :ok
    end
  end

  @doc """
  Public helper for `/attendance/status` so the frontend can disable
  Check-in / Check-out buttons and show a banner on Sundays + company
  holidays without trying a check-in first.

  Returns `nil` on a normal working day, or a map like
  `%{"reason" => "weekly_off", "message" => "..."}` on an off day.
  """
  def off_day_status(employee_id) do
    case check_off_day(employee_id) do
      :ok ->
        nil

      {:error, :weekly_off} ->
        %{"reason" => "weekly_off", "message" => "Today is your weekly off (Sunday)."}

      {:error, :company_holiday} ->
        %{"reason" => "company_holiday", "message" => "Today is a company holiday."}

      _ ->
        nil
    end
  end

  # ----- Late check-in admin review -----

  @doc """
  List all attendance logs in `review_status = "pending"` for the company.
  Used by admins to triage late check-ins.
  """
  def list_pending_reviews(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    # Defensive filter: never surface rows that were synthesised by
    # `AttendanceCron.mark_absent_auto/3` or `sync_attendance_log!/3`.
    # Those use a 04:00 UTC anchor and either no late_reason or a
    # prefix of "Auto-marked:". We require:
    #   1. late_reason is set (no real late check-in goes through
    #      without an employee-supplied reason)
    #   2. late_reason isn't an "Auto-marked:" sentinel
    # Without this, a no-show employee (status="absent") whose row
    # somehow ended up with review_status="pending" would land in the
    # admin's late-review queue.
    from(l in AttendanceLog,
      join: e in Payroll.HR.Employee,
      on: l.employee_id == e.id,
      where:
        e.company_id == ^company_id and l.review_status == "pending" and
          not is_nil(l.late_reason) and l.late_reason != "" and
          not like(l.late_reason, "Auto-marked%"),
      order_by: [asc: l.check_in_at],
      preload: [employee: :user]
    )
    |> Repo.all()
  end

  @doc """
  Apply an admin's decision to a pending late check-in.

    decision = "approved" → log stays as a normal full-day check-in (just late)
    decision = "half_day" → 0.5-day Casual Leave is created/updated for that day
    decision = "absent"   → 1-day Casual Leave is created and the check-in is voided

  Returns `{:ok, log}` on success.
  """
  def review_late_check_in(%Scope{} = scope, log_id, decision, reviewer_user_id, note \\ nil)
      when decision in ~w(approved half_day absent) do
    company_id = Scope.company_id(scope)

    log =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where: l.id == ^log_id and e.company_id == ^company_id,
        preload: [employee: :user]
      )
      |> Repo.one()

    cond do
      is_nil(log) ->
        {:error, :not_found}

      log.review_status != "pending" ->
        {:error, :not_pending}

      true ->
        marker_emp =
          Payroll.HR.get_employee_for_user(scope, reviewer_user_id)

        marker_id = marker_emp && marker_emp.id

        Repo.transaction(fn ->
          # If admin marked half_day or absent, also create the leave_request so
          # payroll's existing LOP/leave logic picks it up.
          case decision do
            "half_day" ->
              _ =
                mark_daily(
                  scope,
                  log.employee_id,
                  log.work_date,
                  "half_day",
                  note || log.late_reason || "Late check-in — half day",
                  marker_id
                )

            "absent" ->
              _ =
                mark_daily(
                  scope,
                  log.employee_id,
                  log.work_date,
                  "absent",
                  note || log.late_reason || "Late check-in — absent",
                  marker_id
                )

            _ ->
              :ok
          end

          {:ok, updated} =
            log
            |> Ecto.Changeset.change(%{
              review_status: decision,
              reviewed_at: DateTime.utc_now() |> DateTime.truncate(:second),
              reviewed_by_user_id: reviewer_user_id,
              review_note: note
            })
            |> Repo.update()

          updated
        end)
        |> case do
          {:ok, updated} -> {:ok, Repo.preload(updated, employee: :user)}
          err -> err
        end
    end
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end

  # Recompute `days` server-side for multi-day leaves so Sundays and
  # company holidays inside the span never burn quota. Mobile/web both
  # ship a client-side estimate for the UI hint, but the source of
  # truth for quota + payroll is here. A 25 May → 5 Jun request (12
  # calendar days, 1 Sunday on 31 May) burns 11 days of quota, not 12
  # — which is what staff like Arbaz expect.
  #
  # Single-day leaves (start_date == end_date) are intentionally
  # passed through: admin uses `days = 0.5` to record half-days
  # ("Left at noon, not well"). Overwriting that to 1 would break
  # half-day tracking, so we trust the client there.
  defp recompute_days_from_range(attrs, %Scope{company: %{id: company_id}})
       when not is_nil(company_id) do
    with {:ok, s} <- to_date(attrs["start_date"]),
         {:ok, e} <- to_date(attrs["end_date"]) do
      if Date.compare(s, e) == :eq do
        attrs
      else
        Map.put(attrs, "days", working_days_between(company_id, s, e))
      end
    else
      _ -> attrs
    end
  end

  defp recompute_days_from_range(attrs, _scope), do: attrs

  @doc """
  Flat list of attendance rows for every employee × every date in
  [from..to]. Used by the admin CSV export endpoint. Joins in leave info
  so absences-via-leave appear as a single status column.

  Each row is a flat map: %{date, employee_code, name, shift, status,
  check_in_at, check_out_at, hours, late_minutes, reason}.
  """
  def attendance_export(%Scope{} = scope, %Date{} = from, %Date{} = to) do
    company_id = Scope.company_id(scope)

    # Exclude:
    #   * Kiosk-mode users (shared phones left at entrances — not
    #     real employees, never check themselves in)
    #   * Owner-role memberships (e.g. "Divya (Owner)" who has an
    #     employee row for admin pay-tracking but isn't on the shift
    #     schedule and shouldn't be on the attendance report)
    # Include both active AND resigned employees so a mid-month
    # resignation (Nandani/Suraj came one day then quit — Himanshu
    # 2026-06-09) still appears with their partial worked count.
    # Resigned-with-zero-activity rows get filtered out downstream.
    employees =
      from(e in Payroll.HR.Employee,
        left_join: u in assoc(e, :user),
        left_join: m in Payroll.Accounts.Membership,
          on: m.user_id == e.user_id and m.company_id == ^company_id,
        where:
          e.company_id == ^company_id and
            e.status in ["active", "resigned"] and
            (is_nil(u.kiosk_mode) or u.kiosk_mode == false) and
            (is_nil(m.role) or m.role != "owner"),
        preload: [:user],
        order_by: [
          asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
        ]
      )
      |> Repo.all()

    logs =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        left_join: u in assoc(e, :user),
        where:
          e.company_id == ^company_id and l.work_date >= ^from and
            l.work_date <= ^to,
        order_by: [
          asc: l.work_date,
          asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
        ]
      )
      |> Repo.all()

    leaves =
      from(r in LeaveRequest,
        join: e in Payroll.HR.Employee,
        on: r.employee_id == e.id,
        where:
          e.company_id == ^company_id and r.status in ["pending", "approved"] and
            r.start_date <= ^to and r.end_date >= ^from,
        preload: [:leave_type]
      )
      |> Repo.all()

    logs_by =
      Enum.group_by(logs, fn l -> {l.employee_id, l.work_date} end)
      |> Enum.into(%{}, fn {k, [first | _]} -> {k, first} end)

    leaves_by_emp = Enum.group_by(leaves, & &1.employee_id)

    company = scope.company

    # Pre-load the calendar context for days with no log + no leave so
    # we can distinguish weekly-off (Sundays) and company holidays
    # from genuine no-record gaps. Without this, the detail PDF
    # showed every Sunday as "No Record" which looked like a missed
    # day. Himanshu 2026-06-09 — "on 7th it was Sunday, should look
    # like non-working day instead of no record".
    weekly_off = Payroll.Accounts.Company.weekly_off_set(company)

    holidays =
      from(h in Payroll.Attendance.Holiday,
        where: h.company_id == ^company_id and h.date >= ^from and h.date <= ^to,
        select: h.date
      )
      |> Repo.all()
      |> MapSet.new()

    # Pre-load all overrides for each employee across the period so the
    # per-day loop below does an O(1) lookup instead of N×N queries.
    overrides_by_emp =
      Enum.into(employees, %{}, fn emp ->
        {emp.id, Payroll.HR.shift_overrides_for_employee_range(emp.id, from, to)}
      end)

    Date.range(from, to)
    |> Enum.flat_map(fn date ->
      Enum.map(employees, fn emp ->
        log = Map.get(logs_by, {emp.id, date})
        leave = find_leave_on(leaves_by_emp[emp.id] || [], date)

        # Effective shift for THIS specific date — respects per-day
        # overrides. Without this, a row for a day when the employee
        # was moved to evening shift would be labelled with their
        # default shift AND judged late against the wrong cutoff.
        effective_shift =
          Map.get(overrides_by_emp[emp.id] || %{}, date, emp.shift)

        late_after = late_after_for(effective_shift, company)

        cond do
          log != nil ->
            # Use the cutoff frozen on the log at check-in so a later
            # shifts-table edit can't retroactively change minutes-late.
            cutoff = log.late_after_at_check_in || late_after

            late_minutes =
              if log.check_in_at && Payroll.Dashboard.late?(log.check_in_at, cutoff) do
                late_minutes_for(log.check_in_at, cutoff)
              else
                0
              end

            hours =
              if log.check_out_at do
                # Same 14h cap as the summary total_hours so the detail
                # PDF never shows a single row with absurd duration.
                # A genuine 12h kitchen day still reads accurately;
                # a 27h forgot-to-checkout day clamps to 14h.
                raw = DateTime.diff(log.check_out_at, log.check_in_at) / 3600.0
                (raw |> min(14.0) |> max(0.0)) |> Float.round(2)
              else
                nil
              end

            %{
              date: Date.to_iso8601(date),
              employee_code: emp.employee_code,
              name: emp.user && emp.user.name,
              shift: effective_shift,
              status: log.review_status,
              check_in_at: log.check_in_at && DateTime.to_iso8601(log.check_in_at),
              check_out_at: log.check_out_at && DateTime.to_iso8601(log.check_out_at),
              hours: hours,
              late_minutes: late_minutes,
              reason: log.late_reason
            }

          leave != nil ->
            %{
              date: Date.to_iso8601(date),
              employee_code: emp.employee_code,
              name: emp.user && emp.user.name,
              shift: effective_shift,
              status: "leave",
              check_in_at: nil,
              check_out_at: nil,
              hours: nil,
              late_minutes: 0,
              reason: leave.reason
            }

          true ->
            # No log, no leave. Don't emit a row if the employee
            # joined after this date.
            #
            # Disambiguate the empty cell so a Sunday or a company
            # holiday doesn't look like a missed day — those are
            # rendered as muted "Weekly Off" / "Holiday" rows in the
            # PDF instead of the bad-status "No Record". Genuine
            # gaps (working day, no clock-in, no leave) still show
            # "No Record" so admin can act on them.
            cond do
              emp.date_of_joining && Date.compare(emp.date_of_joining, date) == :gt ->
                nil

              true ->
                status =
                  cond do
                    MapSet.member?(weekly_off, Date.day_of_week(date)) -> "weekly_off"
                    MapSet.member?(holidays, date) -> "holiday"
                    true -> "no_record"
                  end

                %{
                  date: Date.to_iso8601(date),
                  employee_code: emp.employee_code,
                  name: emp.user && emp.user.name,
                  shift: effective_shift,
                  status: status,
                  check_in_at: nil,
                  check_out_at: nil,
                  hours: nil,
                  late_minutes: 0,
                  reason: nil
                }
            end
        end
      end)
      |> Enum.reject(&is_nil/1)
    end)
  end

  defp find_leave_on(leaves, date) do
    Enum.find(leaves, fn r ->
      Date.compare(r.start_date, date) != :gt and Date.compare(r.end_date, date) != :lt
    end)
  end

  defp late_after_for(shift, company) do
    case company && Payroll.Shifts.get_active_shift(company.id, shift) do
      %Payroll.Shifts.Shift{late_after_time: t} when is_binary(t) and t != "" ->
        t

      _ ->
        case shift do
          "evening" -> (company && company.evening_late_after_time) || "15:15"
          "tech" -> (company && company.tech_late_after_time) || "09:15"
          "ops" -> (company && company.ops_late_after_time) || "09:15"
          _ -> (company && company.morning_late_after_time) || "07:15"
        end
    end
  end

  defp late_minutes_for(%DateTime{} = utc_dt, late_after_str) do
    case String.split(late_after_str, ":", parts: 2) do
      [h, m] ->
        with {hh, ""} <- Integer.parse(h), {mm, ""} <- Integer.parse(m) do
          # IST = UTC+5:30
          ist_dt = DateTime.add(utc_dt, 19_800, :second)
          actual = ist_dt.hour * 60 + ist_dt.minute
          cutoff = hh * 60 + mm
          max(0, actual - cutoff)
        else
          _ -> 0
        end

      _ ->
        0
    end
  end

  @doc """
  Per-employee aggregates over [from..to]. One row per employee. Used by
  the admin "Summary by employee" CSV — fewer numbers Divya has to add
  up by hand.

  Each row: %{employee_code, name, shift, days_worked, half_days,
  absences, approved_leaves, pending_leaves, late_marks, total_hours,
  avg_check_in_ist, working_days, attendance_pct}.
  """
  def attendance_summary_per_employee(%Scope{} = scope, %Date{} = from, %Date{} = to) do
    company_id = Scope.company_id(scope)
    company = scope.company

    # Exclude:
    #   * Kiosk-mode users (shared phones left at entrances — not
    #     real employees, never check themselves in)
    #   * Owner-role memberships (e.g. "Divya (Owner)" who has an
    #     employee row for admin pay-tracking but isn't on the shift
    #     schedule and shouldn't be on the attendance report)
    # Include both active AND resigned employees so a mid-month
    # resignation (Nandani/Suraj — Himanshu 2026-06-09) still
    # appears with their partial worked count. Resigned-with-zero-
    # activity rows get filtered out at the bottom of this fn.
    employees =
      from(e in Payroll.HR.Employee,
        left_join: u in assoc(e, :user),
        left_join: m in Payroll.Accounts.Membership,
          on: m.user_id == e.user_id and m.company_id == ^company_id,
        where:
          e.company_id == ^company_id and
            e.status in ["active", "resigned"] and
            (is_nil(u.kiosk_mode) or u.kiosk_mode == false) and
            (is_nil(m.role) or m.role != "owner"),
        preload: [:user],
        order_by: [
          asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
        ]
      )
      |> Repo.all()

    logs =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where:
          e.company_id == ^company_id and l.work_date >= ^from and
            l.work_date <= ^to
      )
      |> Repo.all()

    leaves =
      from(r in LeaveRequest,
        join: e in Payroll.HR.Employee,
        on: r.employee_id == e.id,
        where:
          e.company_id == ^company_id and r.start_date <= ^to and
            r.end_date >= ^from and r.status != "rejected" and
            r.status != "cancelled"
      )
      |> Repo.all()

    # Lifetime approved leave totals — one query, batched by employee.
    # Used to populate the "Total Leaves" column on the summary PDF
    # (matches Himanshu's manual spreadsheet format). Clamped to TODAY
    # at the leave-end side so future-dated leaves don't inflate the
    # number. Added 2026-06-04.
    today_clamp_global =
      DateTime.utc_now()
      |> DateTime.add(5 * 3600 + 30 * 60, :second)
      |> DateTime.to_date()

    lifetime_leaves =
      from(r in LeaveRequest,
        join: e in Payroll.HR.Employee,
        on: r.employee_id == e.id,
        where:
          e.company_id == ^company_id and r.status == "approved" and
            r.start_date <= ^today_clamp_global
      )
      |> Repo.all()

    lifetime_leaves_by_emp = Enum.group_by(lifetime_leaves, & &1.employee_id)

    # Lifetime half-day attendance LOGS (auto half-days from late check-in
    # never create a leave_request) — each adds 0.5 to "Total leaves" when
    # the date isn't already covered by an approved leave. Per Himanshu
    # 2026-06-25 (Anubhav's Jun-4 half made his total 3, should be 3.5).
    lifetime_half_logs_by_emp =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where: e.company_id == ^company_id and l.review_status == "half_day",
        select: {l.employee_id, l.work_date}
      )
      |> Repo.all()
      |> Enum.group_by(fn {eid, _} -> eid end, fn {_, d} -> d end)

    lifetime_absent_logs_by_emp =
      from(l in AttendanceLog,
        join: e in Payroll.HR.Employee,
        on: l.employee_id == e.id,
        where: e.company_id == ^company_id and l.review_status == "absent",
        select: {l.employee_id, l.work_date}
      )
      |> Repo.all()
      |> Enum.group_by(fn {eid, _} -> eid end, fn {_, d} -> d end)

    holidays =
      from(h in Payroll.Attendance.Holiday,
        where: h.company_id == ^company_id and h.date >= ^from and h.date <= ^to,
        select: h.date
      )
      |> Repo.all()
      |> MapSet.new()

    # Company's weekly off ISO weekdays (default Sun). MapSet for cheap
    # repeated membership checks inside the date range loop.
    weekly_off = Payroll.Accounts.Company.weekly_off_set(company)

    # All company holidays (any date) — for the lifetime "Total leaves"
    # distinct-day count, which spans beyond [from, to].
    all_holidays =
      from(h in Payroll.Attendance.Holiday,
        where: h.company_id == ^company_id,
        select: h.date
      )
      |> Repo.all()
      |> MapSet.new()

    # Calendar working days in the period — calendar days minus
    # configured weekly off days minus company holidays. Used as the
    # denominator for attendance %.
    working_days_in_period =
      Date.range(from, to)
      |> Enum.count(fn d ->
        not MapSet.member?(weekly_off, Date.day_of_week(d)) and
          not MapSet.member?(holidays, d)
      end)

    logs_by_emp = Enum.group_by(logs, & &1.employee_id)
    leaves_by_emp = Enum.group_by(leaves, & &1.employee_id)

    Enum.map(employees, fn emp ->
      emp_logs = Map.get(logs_by_emp, emp.id, [])
      emp_leaves = Map.get(leaves_by_emp, emp.id, [])

      # Per-day shift overrides for this employee. Used to compute
      # each log's correct late_after — an employee overridden to
      # evening on some days within the period must have those days
      # evaluated against evening's 3:15 cutoff, not default morning.
      emp_overrides =
        Payroll.HR.shift_overrides_for_employee_range(emp.id, from, to)

      # Cap each employee's "working days" by their joining date so a
      # mid-period joiner doesn't get penalised for days before they
      # started. (max joining vs `from` as effective start.)
      effective_from =
        if emp.date_of_joining && Date.compare(emp.date_of_joining, from) == :gt do
          emp.date_of_joining
        else
          from
        end

      # Clamp the period end at today so a mid-month report doesn't
      # divide by future working days the employee hasn't had a
      # chance to work yet. Without this, a June report generated on
      # Jun 9 reads as "7.5/26 = 28.8%" when it should be "7.5/7 =
      # ~100%". Himanshu 2026-06-09 — ATT% was 28-30% for everyone
      # on the partial-month PDF. Past-month reports are unaffected
      # because `to` is already <= today. Same today_clamp logic
      # the leave window uses, hoisted up so working_days_for_emp
      # can share it.
      today_clamp =
        DateTime.utc_now()
        |> DateTime.add(5 * 3600 + 30 * 60, :second)
        |> DateTime.to_date()

      effective_to =
        if Date.compare(to, today_clamp) == :gt, do: today_clamp, else: to

      working_days_for_emp =
        if Date.compare(effective_from, effective_to) == :gt do
          0
        else
          Date.range(effective_from, effective_to)
          |> Enum.count(fn d ->
            not MapSet.member?(weekly_off, Date.day_of_week(d)) and
              not MapSet.member?(holidays, d)
          end)
        end

      days_worked = Enum.count(emp_logs, &(&1.review_status == "approved"))
      half_days = Enum.count(emp_logs, &(&1.review_status == "half_day"))

      # Build a set of work_dates covered by an approved leave (any
      # leave touching the [from, to] window). An admin-absent log on
      # a day that ALSO has an approved leave is folded under leaves
      # — counting it under absences AND leaves would double-deduct
      # the same day from net working days. Same rule the dashboard
      # lifetime tile + employee_controller's This Month tile use.
      approved_leave_dates_in_period =
        emp_leaves
        |> Enum.flat_map(fn r ->
          if r.status == "approved" do
            lo = if Date.compare(r.start_date, from) == :lt, do: from, else: r.start_date
            hi = if Date.compare(r.end_date, to) == :gt, do: to, else: r.end_date

            if Date.compare(lo, hi) != :gt,
              do: Date.range(lo, hi) |> Enum.to_list(),
              else: []
          else
            []
          end
        end)
        |> MapSet.new()

      absences =
        Enum.count(emp_logs, fn l ->
          l.review_status == "absent" and
            not MapSet.member?(approved_leave_dates_in_period, l.work_date)
        end)

      # Clamp the leave window to MIN(period_end, today_IST) so the
      # downloadable PDF / CSV / HTML summary never inflates the
      # "leaves taken" column with future days. Without this, an
      # employee currently on a 12-day approved leave that ends in
      # June reads as "12 leaves taken" on a 1-26 May summary —
      # misleading for payroll close. Shashank flagged this on
      # 2026-05-26.
      #
      # Working-day-units throughout to match r.days's semantics (same
      # fix shape as dashboard.ex since_joining/3 and employee_controller
      # profile/2 — those three places agree now).
      # today_clamp + effective_to are computed once at the top of
      # this Enum.map and reused here (also used for working_days_for_emp
      # so ATT% denominator stays consistent with the leave clamp).
      # DISTINCT working leave-days in the period — overlapping leave
      # requests no longer double-count a date (excl weekly-offs + holidays).
      approved_leaves =
        distinct_leave_day_count(
          Enum.filter(emp_leaves, &(&1.status == "approved")),
          effective_from,
          effective_to,
          weekly_off,
          holidays
        )

      pending_leaves =
        distinct_leave_day_count(
          Enum.filter(emp_leaves, &(&1.status == "pending")),
          effective_from,
          effective_to,
          weekly_off,
          holidays
        )

      # Per-log effective late_after — caches per-shift to avoid
      # re-resolving the Shifts table 30 times for the same shift code.
      {late_marks, _cache} =
        Enum.reduce(emp_logs, {0, %{}}, fn l, {count, cache} ->
          if l.check_in_at do
            effective_shift = Map.get(emp_overrides, l.work_date, emp.shift)

            {la, cache} =
              case Map.get(cache, effective_shift) do
                nil ->
                  v = late_after_for(effective_shift, company)
                  {v, Map.put(cache, effective_shift, v)}

                v ->
                  {v, cache}
              end

            # Frozen cutoff on the log wins over the live one.
            cutoff = l.late_after_at_check_in || la

            if Payroll.Dashboard.late?(l.check_in_at, cutoff),
              do: {count + 1, cache},
              else: {count, cache}
          else
            {count, cache}
          end
        end)

      # Only count hours from logs that are actually counted as work
      # (approved / half_day / pending). An "absent" log can still have
      # both timestamps if HR later flipped the status — including its
      # duration would inflate hours for someone who didn't really
      # work that day. Per-log cap at 14h defends against bad
      # check_out_at values (stale auto-close, manual edit) so one
      # rogue row can't dominate. Nandani Thapa 2026-06-09 — was
      # showing 30.47h on 1.5 worked days.
      total_hours =
        emp_logs
        |> Enum.filter(fn l ->
          l.check_in_at && l.check_out_at &&
            l.review_status in ["approved", "half_day", "pending"]
        end)
        |> Enum.reduce(0.0, fn l, acc ->
          raw = DateTime.diff(l.check_out_at, l.check_in_at) / 3600.0
          acc + (raw |> min(14.0) |> max(0.0))
        end)
        |> Float.round(2)

      # Average IST check-in time (e.g. "9:42 AM") across approved days.
      checked_in_minutes =
        emp_logs
        |> Enum.filter(&(&1.check_in_at && &1.review_status == "approved"))
        |> Enum.map(fn l ->
          ist = DateTime.add(l.check_in_at, 19_800, :second)
          ist.hour * 60 + ist.minute
        end)

      avg_check_in_ist =
        case checked_in_minutes do
          [] ->
            ""

          mins ->
            avg = Enum.sum(mins) / length(mins)
            h = trunc(avg / 60)
            m = trunc(avg) |> rem(60)
            {hh, ampm} =
              cond do
                h == 0 -> {12, "AM"}
                h < 12 -> {h, "AM"}
                h == 12 -> {12, "PM"}
                true -> {h - 12, "PM"}
              end

            "#{hh}:#{String.pad_leading(Integer.to_string(m), 2, "0")} #{ampm}"
        end

      # Attendance % = days actually worked ÷ calendar working days the
      # employee was expected to be at work (clamped at today). Half
      # days count as 0.5. Capped at 100% so the math stays sensible
      # at month boundaries.
      #
      # Himanshu 2026-06-09 — switched from "compliance" (denominator
      # excluded approved leaves, so all-leave reads 100%) to
      # "physical presence" view: leaves DO penalize the percentage.
      # An employee who took 6 of 8 working days as leave now reads
      # 2/8 = 25%, not 100%. The LEAVES column right next to ATT%
      # gives the context HR needs to interpret the low number.
      worked_decimal =
        Decimal.add(
          Decimal.new(days_worked),
          Decimal.mult(Decimal.new(half_days), Decimal.from_float(0.5))
        )

      expected_decimal = Decimal.new(working_days_for_emp)
      # approved_leaves still surfaces in the LEAVES column — just no
      # longer subtracted from the ATT% denominator.
      _ = approved_leaves

      attendance_pct =
        cond do
          Decimal.compare(expected_decimal, Decimal.new(0)) != :gt ->
            "—"

          true ->
            raw =
              Decimal.div(worked_decimal, expected_decimal)
              |> Decimal.mult(Decimal.new(100))

            capped =
              if Decimal.compare(raw, Decimal.new(100)) == :gt do
                Decimal.new(100)
              else
                raw
              end

            capped |> Decimal.round(1) |> Decimal.to_string(:normal)
        end

      # NET % — second view of attendance for HR. Same numerator
      # (days worked + half × 0.5) but the denominator EXCLUDES
      # approved leaves, so an employee who took 6 of 8 working days
      # as leave and worked the other 2 reads 100% here (not 25% like
      # ATT%). Himanshu 2026-06-09 — wants both columns side-by-side
      # so admin can spot "low ATT% because of leaves vs low ATT%
      # because of no-shows".
      net_expected_decimal =
        Decimal.sub(Decimal.new(working_days_for_emp), approved_leaves)

      net_pct =
        cond do
          Decimal.compare(net_expected_decimal, Decimal.new(0)) != :gt ->
            "—"

          true ->
            raw =
              Decimal.div(worked_decimal, net_expected_decimal)
              |> Decimal.mult(Decimal.new(100))

            capped =
              if Decimal.compare(raw, Decimal.new(100)) == :gt do
                Decimal.new(100)
              else
                raw
              end

            capped |> Decimal.round(1) |> Decimal.to_string(:normal)
        end

      # Last day the employee actually showed up in the period —
      # surface for resigned-mid-period rows so the REMARK column can
      # say "Resigned · last day 5 Jun" instead of just "Resigned".
      # Helps admin remember when Nandani/Suraj actually stopped.
      last_worked_date =
        emp_logs
        |> Enum.filter(&(&1.review_status in ["approved", "half_day"]))
        |> Enum.map(& &1.work_date)
        |> case do
          [] -> nil
          dates -> Enum.max(dates, Date)
        end

      # Lifetime approved leaves (across all periods). Clamped at the
      # leave-end side via today_clamp_global above so an admin
      # downloading a May report doesn't see future-dated June leaves
      # in the lifetime total. Sums working-day units (r.days), same
      # semantics as approved_leaves above.
      # Lifetime leave coverage map (de-duped, excl weekly-off/holidays,
      # clamped at today). total_leaves = its sum + 0.5 per uncovered
      # half-day log. The SAME map then tells us which lifetime absences
      # aren't already a leave day, so "Leave + Absent" never double-counts.
      lifetime_cov =
        build_leave_coverage(
          Map.get(lifetime_leaves_by_emp, emp.id, []),
          ~D[2000-01-01],
          today_clamp_global,
          weekly_off,
          all_holidays
        )

      lifetime_uncovered? = fn d ->
        Date.compare(d, today_clamp_global) != :gt and
          not MapSet.member?(weekly_off, Date.day_of_week(d)) and
          not MapSet.member?(all_holidays, d) and
          not Map.has_key?(lifetime_cov, d)
      end

      lifetime_half_extra =
        Map.get(lifetime_half_logs_by_emp, emp.id, [])
        |> Enum.count(lifetime_uncovered?)
        |> Kernel.*(0.5)

      lifetime_approved =
        ((lifetime_cov |> Map.values() |> Enum.sum()) + lifetime_half_extra)
        |> normalize_leave_sum()

      # All-time absences (absent logs not already a leave day).
      lifetime_absences =
        Map.get(lifetime_absent_logs_by_emp, emp.id, [])
        |> Enum.count(lifetime_uncovered?)

      %{
        employee_id: emp.id,
        employee_code: emp.employee_code,
        name: emp.user && emp.user.name,
        shift: emp.shift,
        # DOJ stays as the raw value. Working duration is "tenure
        # AS OF TODAY (IST)" — admins read this as "how long has
        # this person been with us" and expect the answer not to
        # drift if they re-export a past month. Anchoring against
        # `to` (the report period end) made fresh joiners look
        # older than they were (Sagar joined Jun 2, weekly report
        # ends Jun 7 → showed "5 days" when his real tenure was
        # 2 days). Lifetime leaves are clamped to today the same
        # way (today_clamp_global above).
        date_of_joining: emp.date_of_joining,
        working_duration:
          working_duration_string(emp.date_of_joining, today_clamp_global),
        total_leaves:
          lifetime_approved
          |> Decimal.round(2)
          |> Decimal.normalize()
          |> Decimal.to_string(:normal),
        total_absent:
          Decimal.new(lifetime_absences)
          |> Decimal.round(2)
          |> Decimal.normalize()
          |> Decimal.to_string(:normal),
        days_worked: days_worked,
        # Effective worked days = full days + half-days × 0.5 (a half day is
        # 0.5 worked). The PDF already shows this; preview + CSV now use this
        # too so "Worked" matches everywhere. Per Himanshu 2026-06-09/26.
        worked_effective:
          if(half_days == 0,
            do: to_string(days_worked),
            else: :erlang.float_to_binary(days_worked + half_days * 0.5, decimals: 1)
          ),
        half_days: half_days,
        absences: absences,
        # round to 2dp + normalize so we don't render "2.0000…000" on
        # the CSV / HTML / PDF when the working-day overlap math
        # multiplies a whole-number Decimal through a high-precision
        # division. Decimal.normalize strips the trailing zeros so
        # "2" reads as "2" and a real half-day still shows as "0.5".
        approved_leaves:
          approved_leaves
          |> Decimal.round(2)
          |> Decimal.normalize()
          |> Decimal.to_string(:normal),
        pending_leaves:
          pending_leaves
          |> Decimal.round(2)
          |> Decimal.normalize()
          |> Decimal.to_string(:normal),
        late_marks: late_marks,
        total_hours: total_hours,
        avg_check_in_ist: avg_check_in_ist,
        working_days: working_days_for_emp,
        attendance_pct: attendance_pct,
        working_days_in_period: working_days_in_period,
        # Surface the employee's HR status so the PDF can show a
        # "Resigned" chip on rows that aren't currently active.
        # Himanshu 2026-06-09 — Nandani/Suraj resigned mid-month
        # but still need to show their partial-month worked count.
        status: emp.status,
        # NET % column — physical-presence ATT% net of approved
        # leaves (see net_pct comment above for the why).
        net_pct: net_pct,
        # Last day the employee was physically at work in this
        # period — used in the REMARK column for resigned rows.
        last_worked: last_worked_date,
        # "Leave + Absent" column = this period's leaves + absences.
        leave_plus_absent:
          Decimal.add(lifetime_approved, Decimal.new(lifetime_absences))
          |> Decimal.round(2)
          |> Decimal.normalize()
          |> Decimal.to_string(:normal)
      }
    end)
    # Drop resigned employees who had zero activity in the period.
    # An active employee always shows up (even with 0 worked, so the
    # row reads "absent all month"); a resigned employee only shows
    # up if they actually clocked something — full day, half day,
    # or approved leave that overlapped this period.
    |> Enum.reject(fn r ->
      r.status == "resigned" and r.days_worked == 0 and r.half_days == 0 and
        r.approved_leaves == "0" and r.pending_leaves == "0" and r.absences == 0
    end)
  end

  # date => coverage (0.5 for a single-date half-day leave, else 1.0) for
  # every working day (excl weekly-off + holidays) inside [clamp_from,
  # clamp_to] covered by `leaves`. Overlapping leaves merge (max per date).
  defp build_leave_coverage(leaves, %Date{} = clamp_from, %Date{} = clamp_to, weekly_off, holiday_set) do
    if Date.compare(clamp_from, clamp_to) == :gt do
      %{}
    else
      Enum.reduce(leaves, %{}, fn r, acc ->
        lo = if Date.compare(r.start_date, clamp_from) == :lt, do: clamp_from, else: r.start_date
        hi0 = r.end_date || r.start_date
        hi = if Date.compare(hi0, clamp_to) == :gt, do: clamp_to, else: hi0

        if Date.compare(lo, hi) == :gt do
          acc
        else
          single? = is_nil(r.end_date) or Date.compare(r.start_date, r.end_date) == :eq

          val =
            if single? and Decimal.compare(r.days || Decimal.new(0), Decimal.new("0.5")) == :eq,
              do: 0.5,
              else: 1.0

          Enum.reduce(Date.range(lo, hi), acc, fn d, day_acc ->
            if MapSet.member?(weekly_off, Date.day_of_week(d)) or MapSet.member?(holiday_set, d) do
              day_acc
            else
              Map.update(day_acc, d, val, fn ex -> max(ex, val) end)
            end
          end)
        end
      end)
    end
  end

  # Sum of DISTINCT working leave-days covered by `leaves` within the range.
  defp distinct_leave_day_count(leaves, clamp_from, clamp_to, weekly_off, holiday_set) do
    build_leave_coverage(leaves, clamp_from, clamp_to, weekly_off, holiday_set)
    |> Map.values()
    |> Enum.sum()
    |> normalize_leave_sum()
  end

  # Lifetime "Total leaves": distinct approved leave-days (clamped at today)
  # PLUS 0.5 for each half-day LOG date not already covered by a leave (and
  # not a weekly-off / holiday). Half-day logs that DO coincide with a 0.5
  # leave are already counted via the coverage map, so they don't double.
  defp lifetime_leave_total(leaves, half_log_dates, %Date{} = clamp_to, weekly_off, holiday_set) do
    coverage = build_leave_coverage(leaves, ~D[2000-01-01], clamp_to, weekly_off, holiday_set)

    half_extra =
      Enum.reduce(half_log_dates, 0.0, fn d, acc ->
        cond do
          Date.compare(d, clamp_to) == :gt -> acc
          MapSet.member?(weekly_off, Date.day_of_week(d)) -> acc
          MapSet.member?(holiday_set, d) -> acc
          Map.has_key?(coverage, d) -> acc
          true -> acc + 0.5
        end
      end)

    ((coverage |> Map.values() |> Enum.sum()) + half_extra)
    |> normalize_leave_sum()
  end

  defp normalize_leave_sum(n) when is_float(n), do: n |> Float.round(2) |> Decimal.from_float()
  defp normalize_leave_sum(n), do: Decimal.new(n)

  @doc """
  Distinct working leave-days for one employee over [from, to] — the SINGLE
  source of truth for "leaves taken", used by BOTH the attendance summary
  report and the employee profile page so they can never disagree. De-dupes
  overlapping leave requests, excludes weekly-offs + holidays, and adds 0.5
  for each half-day attendance-log not already covered by a leave. Returns a
  Decimal. Per Himanshu 2026-06-25.
  """
  def employee_leave_days(company_id, employee_id, %Date{} = from, %Date{} = to) do
    weekly_off = company_weekly_off_set(company_id)

    holiday_set =
      from(h in Holiday, where: h.company_id == ^company_id, select: h.date)
      |> Repo.all()
      |> MapSet.new()

    leaves =
      from(r in LeaveRequest,
        where: r.employee_id == ^employee_id and r.status == "approved"
      )
      |> Repo.all()

    half_dates =
      from(l in AttendanceLog,
        where: l.employee_id == ^employee_id and l.review_status == "half_day",
        select: l.work_date
      )
      |> Repo.all()

    coverage = build_leave_coverage(leaves, from, to, weekly_off, holiday_set)

    half_extra =
      Enum.reduce(half_dates, 0.0, fn d, acc ->
        cond do
          Date.compare(d, from) == :lt -> acc
          Date.compare(d, to) == :gt -> acc
          MapSet.member?(weekly_off, Date.day_of_week(d)) -> acc
          MapSet.member?(holiday_set, d) -> acc
          Map.has_key?(coverage, d) -> acc
          true -> acc + 0.5
        end
      end)

    ((coverage |> Map.values() |> Enum.sum()) + half_extra)
    |> normalize_leave_sum()
  end

  @doc """
  "1 year 1 month", "9 months 29 days", "24 days", "" — calendar-
  aware diff between joining date and the report's period-end. We
  borrow days from the previous month when the day-of-month rolls
  backwards (e.g. Nov 7 → May 28 borrows from April when computing
  the day component). Returns "" when DOJ is nil or after the
  period end (a fresh employee with no tenure yet).

  Matches the spreadsheet format Divya was maintaining by hand.
  Added 2026-06-04.
  """
  def working_duration_string(nil, _to), do: ""

  def working_duration_string(%Date{} = doj, %Date{} = to) do
    if Date.compare(doj, to) == :gt do
      ""
    else
      {years, months, days} = date_components(doj, to)

      parts =
        []
        |> maybe_part(years, "year")
        |> maybe_part(months, "month")
        |> maybe_part(days, "day")

      case parts do
        [] -> "0 days"
        _ -> Enum.join(parts, " ")
      end
    end
  end

  defp maybe_part(parts, 0, _label), do: parts
  defp maybe_part(parts, n, label),
    do: parts ++ ["#{n} #{label}#{if n == 1, do: "", else: "s"}"]

  # Calendar-aware (years, months, days) breakdown. Algorithm:
  #   1. Naïve subtract Y/M/D field-by-field.
  #   2. If day_diff went negative, borrow days from the previous
  #      month's actual length (so May 28 − Nov 7 borrows April's
  #      30 days, not a flat 30/31).
  #   3. If month_diff then went negative, borrow 12 months from
  #      years.
  defp date_components(%Date{} = doj, %Date{} = finish) do
    y_diff = finish.year - doj.year
    m_diff = finish.month - doj.month
    d_diff = finish.day - doj.day

    {months_borrowed, days} =
      if d_diff < 0 do
        # Day 1 of `finish` → subtract 1 day = last day of previous month.
        prev_end = Date.add(%{finish | day: 1}, -1)
        {1, d_diff + prev_end.day}
      else
        {0, d_diff}
      end

    m_diff = m_diff - months_borrowed

    {years, months} =
      if m_diff < 0 do
        {y_diff - 1, m_diff + 12}
      else
        {y_diff, m_diff}
      end

    {max(years, 0), max(months, 0), max(days, 0)}
  end
end
