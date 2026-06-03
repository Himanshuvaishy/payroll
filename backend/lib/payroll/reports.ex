defmodule Payroll.Reports do
  @moduledoc """
  Cross-employee report aggregations for the admin Reports surface.

  Distinct from `Payroll.Dashboard` which is per-employee (one user
  asking "how am I doing?"). Reports build one row per employee for
  every staff member in the scoped company so an owner / HR can scan
  the team at a glance.

  Today this module only has the late-coming report; the long-term
  plan is to grow it into the home of all multi-employee aggregates
  (attendance summary, leave usage, etc.) so each new report doesn't
  bloat the already-450-line attendance.ex.
  """

  import Ecto.Query, warn: false

  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.Attendance.AttendanceLog
  alias Payroll.HR.Employee
  alias Payroll.HR.Department
  alias Payroll.HR.Designation
  alias Payroll.Accounts.User
  alias Payroll.Dashboard

  # IST offset for clock-time math when we render "10:15 IST"
  # alongside late minutes. Matches the convention used everywhere
  # else in this codebase.
  @ist_offset_seconds 5 * 3600 + 30 * 60

  @doc """
  Late-coming report — one row per employee for the given date range.

  Opts:
    * `:from` — Date, start of range (inclusive). Defaults to today's
      IST date minus 30 days.
    * `:to` — Date, end of range (inclusive). Defaults to today's
      IST date.
    * `:team` — optional string; filters employees by department name
      (case-insensitive). "all" / nil = no filter.
    * `:include_resigned` — boolean; defaults to false so the report
      excludes resigned / terminated staff by default.

  Returns:

      %{
        period: %{from: ~D[...], to: ~D[...]},
        employees: [
          %{
            employee_id: 14,
            name: "Anubhav",
            designation: "Engineer",
            department: "Tech",
            shift: "tech",
            late_count: 5,
            total_logged_days: 22,
            late_rate_pct: 22.7,        # late_count / logged * 100
            total_late_minutes: 90,
            avg_late_minutes: 18,
            recent_lates: [
              %{
                work_date: ~D[2026-05-22],
                check_in_time_ist: "09:30",
                minutes_late: 15,
                reason: "Metro delay",
                review_status: "approved"
              },
              ...
            ]
          },
          ...
        ],
        summary: %{
          total_late_instances: 42,
          employees_with_lates: 8,
          total_employees: 17,
          avg_minutes_late: 22,
          worst_employee: %{name: "Atul", late_count: 9}
        }
      }

  Sorted by late_count desc, name asc.

  Cost notes:
    * One employees+joins query.
    * One attendance_logs query for the whole range.
    * Per-employee in-memory reduce with a {shift_code → late_after}
      memo so a 30-day × 17-employee report does ~4 shift lookups,
      not 510.
  """
  def late_coming_report(%Scope{} = scope, opts \\ []) do
    company_id = Scope.company_id(scope)
    today_ist = today_ist()

    to = opts[:to] || today_ist
    from = opts[:from] || Date.add(to, -30)
    team_filter = normalise_team(opts[:team])
    include_resigned = opts[:include_resigned] || false

    employees = list_employees(company_id, team_filter, include_resigned)
    employee_ids = Enum.map(employees, & &1.id)

    logs =
      if employee_ids == [] do
        []
      else
        from(l in AttendanceLog,
          where:
            l.employee_id in ^employee_ids and
              l.work_date >= ^from and l.work_date <= ^to and
              not is_nil(l.check_in_at),
          order_by: [asc: l.work_date],
          select: %{
            employee_id: l.employee_id,
            work_date: l.work_date,
            check_in_at: l.check_in_at,
            late_reason: l.late_reason,
            review_status: l.review_status,
            # Pulled in so classify_logs/5 can use each log's frozen
            # cutoff rather than the live one (added 2026-05-29 for the
            # late-report-immutability fix).
            late_after_at_check_in: l.late_after_at_check_in
          }
        )
        |> Repo.all()
      end

    logs_by_employee = Enum.group_by(logs, & &1.employee_id)

    # Pre-fetch shift overrides for every employee in one query so we
    # don't make N+1 calls to HR.shift_overrides_for_employee_range.
    overrides_by_employee = bulk_shift_overrides(employee_ids, from, to)

    # Memoise {shift_code → late_after_str} across the whole report.
    # All employees share the same shifts table, so the cache is
    # global (not per-employee).
    {:ok, cache_agent} = Agent.start_link(fn -> %{} end)

    try do
      rows =
        Enum.map(employees, fn emp ->
          emp_logs = Map.get(logs_by_employee, emp.id, [])
          overrides = Map.get(overrides_by_employee, emp.id, %{})

          {late_logs, total_late_minutes} =
            classify_logs(scope, emp, emp_logs, overrides, cache_agent)

          late_count = length(late_logs)
          # total_logged_days = days the employee actually checked in.
          # Excludes the cron's auto-marked absent placeholders so the
          # late_rate denominator isn't inflated by days the employee
          # was off the floor entirely.
          total_logged =
            Enum.count(emp_logs, fn l ->
              l.review_status != "absent" and
                not (is_binary(l.late_reason) and
                       String.starts_with?(l.late_reason, "Auto-marked"))
            end)

          recent =
            late_logs
            |> Enum.sort_by(& &1.work_date, {:desc, Date})
            |> Enum.take(5)
            |> Enum.map(&shape_recent/1)

          %{
            employee_id: emp.id,
            name: emp.name,
            designation: emp.designation,
            department: emp.department,
            shift: emp.shift,
            status: emp.status,
            late_count: late_count,
            total_logged_days: total_logged,
            late_rate_pct: rate(late_count, total_logged),
            total_late_minutes: total_late_minutes,
            avg_late_minutes:
              if(late_count > 0, do: round(total_late_minutes / late_count), else: 0),
            recent_lates: recent
          }
        end)
        |> Enum.sort_by(&{-&1.late_count, &1.name})

      summary = summarise(rows)

      %{
        period: %{from: from, to: to},
        employees: rows,
        summary: summary
      }
    after
      Agent.stop(cache_agent)
    end
  end

  # -- internals ------------------------------------------------------

  defp list_employees(company_id, team_filter, include_resigned) do
    # Excludes kiosk-mode users (added 2026-06-03). The shared
    # restaurant phones auto-create Employee rows during OTP signup,
    # but they're DEVICES, not employees — they don't have shifts,
    # don't check in, and shouldn't show up in the late-coming report
    # roster (which previously inflated the "11/19" denominator by
    # counting the 3 kiosk phones as employees).
    base =
      from e in Employee,
        join: u in User,
        on: u.id == e.user_id,
        left_join: d in Department,
        on: d.id == e.department_id,
        left_join: des in Designation,
        on: des.id == e.designation_id,
        where:
          e.company_id == ^company_id and
            (is_nil(u.kiosk_mode) or u.kiosk_mode == false),
        select: %{
          id: e.id,
          name: u.name,
          shift: e.shift,
          status: e.status,
          designation: des.title,
          department: d.name,
          date_of_joining: e.date_of_joining
        }

    base =
      if include_resigned do
        base
      else
        from [e, _u, _d, _des] in base, where: e.status == "active"
      end

    base =
      case team_filter do
        nil ->
          base

        team when is_binary(team) ->
          # case-insensitive department name match
          from [_e, _u, d, _des] in base,
            where: fragment("LOWER(?)", d.name) == ^team
      end

    Repo.all(base)
  end

  defp bulk_shift_overrides([], _from, _to), do: %{}

  defp bulk_shift_overrides(employee_ids, from, to) do
    Payroll.HR.ShiftOverride
    |> Ecto.Query.where([s], s.employee_id in ^employee_ids and s.date >= ^from and s.date <= ^to)
    |> Repo.all()
    |> Enum.reduce(%{}, fn ov, acc ->
      Map.update(acc, ov.employee_id, %{ov.date => ov.shift}, fn existing ->
        Map.put(existing, ov.date, ov.shift)
      end)
    end)
  end

  # Walks the employee's logs; for each one, resolves the effective
  # shift (override or default), pulls the late_after cutoff from the
  # cache, asks Dashboard.late?/2, and accumulates the minutes-past
  # if late. Returns {[late_log_with_minutes], total_late_minutes}.
  defp classify_logs(scope, emp, logs, overrides, cache_agent) do
    Enum.reduce(logs, {[], 0}, fn log, {lates_acc, mins_acc} ->
      effective_shift = Map.get(overrides, log.work_date, emp.shift)
      live_late_after = get_or_cache_late_after(scope, effective_shift, cache_agent)

      # Prefer the cutoff frozen on the log at check-in time — that's
      # what locks the lateness judgment against later shifts-table
      # edits. Fall back to the live cutoff only for pre-migration
      # rows that pre-date the backfill (i.e. nil column).
      cutoff = log.late_after_at_check_in || live_late_after

      cond do
        # Skip auto-marked absences. The attendance cron drops a
        # placeholder log with check_in_at set to the cutoff time
        # (so the day appears in attendance grids) for staff who
        # neither checked in nor filed leave. Those aren't lates,
        # they're absences. Matching the filter from
        # Dashboard.late_marks_since_joining so the two surfaces
        # agree.
        log.review_status == "absent" ->
          {lates_acc, mins_acc}

        is_binary(log.late_reason) and
            String.starts_with?(log.late_reason, "Auto-marked") ->
          {lates_acc, mins_acc}

        Dashboard.late?(log.check_in_at, cutoff) ->
          minutes_late = minutes_past_cutoff(log.check_in_at, cutoff)

          late_log =
            log
            |> Map.put(:minutes_late, minutes_late)
            |> Map.put(:effective_shift, effective_shift)

          {[late_log | lates_acc], mins_acc + minutes_late}

        true ->
          {lates_acc, mins_acc}
      end
    end)
  end

  defp get_or_cache_late_after(scope, shift, cache_agent) do
    Agent.get_and_update(cache_agent, fn cache ->
      case Map.get(cache, shift) do
        nil ->
          v = Dashboard.late_after_for_shift(scope, shift)
          {v, Map.put(cache, shift, v)}

        v ->
          {v, cache}
      end
    end)
  end

  # Minutes between check-in and the cutoff in IST. Returns 0 if the
  # cutoff string is malformed (matches Dashboard.late?/2 fail-soft).
  defp minutes_past_cutoff(%DateTime{} = utc_dt, late_after_str) do
    ist_dt = DateTime.add(utc_dt, @ist_offset_seconds, :second)
    actual = ist_dt.hour * 60 + ist_dt.minute

    case String.split(late_after_str || "", ":") do
      [h, m | _] ->
        with {hh, _} <- Integer.parse(h),
             {mm, _} <- Integer.parse(m) do
          max(0, actual - (hh * 60 + mm))
        else
          _ -> 0
        end

      _ ->
        0
    end
  end

  defp shape_recent(log) do
    ist = DateTime.add(log.check_in_at, @ist_offset_seconds, :second)
    hh = ist.hour |> Integer.to_string() |> String.pad_leading(2, "0")
    mm = ist.minute |> Integer.to_string() |> String.pad_leading(2, "0")

    %{
      work_date: log.work_date,
      check_in_time_ist: "#{hh}:#{mm}",
      minutes_late: log.minutes_late,
      reason: log.late_reason,
      review_status: log.review_status
    }
  end

  defp rate(_late, 0), do: 0.0

  defp rate(late, total) do
    Float.round(late / total * 100, 1)
  end

  defp summarise(rows) do
    total_late = Enum.sum(Enum.map(rows, & &1.late_count))
    total_minutes = Enum.sum(Enum.map(rows, & &1.total_late_minutes))

    with_lates = Enum.filter(rows, &(&1.late_count > 0))
    worst = Enum.max_by(rows, & &1.late_count, fn -> nil end)

    %{
      total_late_instances: total_late,
      total_late_minutes: total_minutes,
      avg_minutes_late:
        if(total_late > 0, do: round(total_minutes / total_late), else: 0),
      employees_with_lates: length(with_lates),
      total_employees: length(rows),
      worst_employee:
        case worst do
          nil -> nil
          %{late_count: 0} -> nil
          %{name: n, late_count: c} -> %{name: n, late_count: c}
        end
    }
  end

  defp normalise_team(nil), do: nil
  defp normalise_team(""), do: nil

  defp normalise_team(team) when is_binary(team) do
    case String.downcase(team) do
      "all" -> nil
      v -> v
    end
  end

  defp today_ist do
    now_utc = DateTime.utc_now()
    ist = DateTime.add(now_utc, @ist_offset_seconds, :second)
    DateTime.to_date(ist)
  end
end
