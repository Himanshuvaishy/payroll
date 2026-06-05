defmodule Payroll.CheckOutReminder do
  @moduledoc """
  Pings any employee who is still on the clock 1 hour past their
  shift's `end_time`. Idempotent — once a reminder fires for a
  given attendance_log, the `forgot_checkout_reminded_at` stamp
  blocks the next tick from re-pinging.

  Resolution rule for "when is shift end?":
    1. Look up the employee's shift in the `shifts` table.
    2. Read `end_time` (HH:MM in IST).
    3. Treat that as "today_ist_at(end_time)" relative to the
       attendance_log's work_date.
    4. Fire ping once `now_ist >= end_time + 1h` AND the log is
       still open AND we haven't pinged it yet.

  Invoked from the release every 15 minutes via systemd timer
  (payroll-checkout-reminder.timer).
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Attendance.AttendanceLog
  alias Payroll.HR.Employee
  alias Payroll.Accounts.User
  alias Payroll.Shifts
  alias Payroll.Notifications
  require Logger

  @ist_offset_seconds 19_800
  @reminder_delay_minutes 60

  def notify_pending() do
    # Only consider GENUINE tap-ins: rows with a check-in selfie
    # on file. The admin "Mark Absent" action writes a synthetic
    # 9:30 IST (04:00 UTC) row with check_in_at set but NO selfie,
    # which used to fool this query into telling the absent
    # employee "you checked in 10h ago, please tap out" — exactly
    # the bug Himanshu hit on 2026-06-05. We also skip rows whose
    # review_status is already "absent" or "rejected".
    candidates =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        left_join: u in User, on: u.id == e.user_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            is_nil(al.forgot_checkout_reminded_at) and
            not is_nil(al.check_in_selfie_path) and
            al.check_in_selfie_path != "" and
            al.review_status not in ["absent", "rejected"] and
            e.status == "active",
        preload: [employee: {e, user: u}]
      )
      |> Repo.all()
      # And finally: skip any candidate whose work_date is covered
      # by an approved leave_request — if Divya approved Himanshu's
      # leave for today, he shouldn't get a "you forgot to check
      # out" SMS at 7 PM. Done in Elixir so we keep the SQL simple
      # and don't have to introduce a sub-query join.
      |> Enum.reject(&approved_leave_covers?/1)

    {sent, skipped} =
      Enum.reduce(candidates, {0, 0}, fn log, {s, sk} ->
        if should_remind?(log) do
          remind!(log)
          {s + 1, sk}
        else
          {s, sk + 1}
        end
      end)

    Logger.info(
      "[CheckOutReminder] checked #{length(candidates)} pending log(s) — " <>
        "sent #{sent}, not-yet-due #{skipped}"
    )

    {:ok, sent}
  end

  # Reminder due if `end_time + 1h` (in IST, relative to the log's
  # work_date) has passed. Falls back to a 9h-after-check-in default
  # if the shifts table doesn't have the row — protects against
  # missing data without crashing the cron.
  defp should_remind?(%AttendanceLog{check_in_at: nil}), do: false

  defp should_remind?(%AttendanceLog{employee: emp, work_date: work_date} = log) do
    company_id = emp && emp.company_id

    # Effective shift for the log's work_date (override-aware). An
    # employee moved from morning → evening shift for the day must
    # be reminded against their evening cutoff, not the default
    # morning cutoff — otherwise we'd ping them at 4 PM while they're
    # still in the middle of their evening shift.
    shift_code =
      if emp && work_date,
        do: Payroll.HR.shift_for_date(emp, work_date),
        else: emp && emp.shift

    # Load company once so the weekly-off check (configurable per
    # company, defaults to Sun) doesn't query for each candidate log.
    company = company_id && Payroll.Repo.get(Payroll.Accounts.Company, company_id)

    cond do
      # Suppress the "you forgot to check out" ping on the employee's
      # weekly off or a company holiday. Surfacing it on a day off
      # (when they aren't supposed to be working at all) makes the
      # system look broken. Filters by `work_date` so carry-over
      # check-ins from a working day into Sunday still behave
      # correctly (work_date stays Saturday).
      is_struct(work_date, Date) and company &&
          Payroll.Accounts.Company.weekly_off?(company, work_date) ->
        false

      is_struct(work_date, Date) and company_id != nil and holiday_on?(company_id, work_date) ->
        false

      true ->
        check_shift_window(log, company_id, shift_code)
    end
  end

  defp holiday_on?(company_id, %Date{} = date) do
    Repo.exists?(
      from h in Payroll.Attendance.Holiday,
        where: h.company_id == ^company_id and h.date == ^date
    )
  end

  # True if an approved leave_request covers this log's work_date.
  # Used to suppress checkout reminders on days the employee is
  # legitimately off (admin approved the leave, no work expected).
  defp approved_leave_covers?(%AttendanceLog{employee_id: emp_id, work_date: %Date{} = wd}) do
    Repo.exists?(
      from r in Payroll.Attendance.LeaveRequest,
        where:
          r.employee_id == ^emp_id and r.status == "approved" and
            r.start_date <= ^wd and r.end_date >= ^wd
    )
  end

  defp approved_leave_covers?(_), do: false

  defp check_shift_window(log, company_id, shift_code) do
    case Shifts.get_active_shift(company_id, shift_code) do
      %Payroll.Shifts.Shift{end_time: end_time} when is_binary(end_time) and end_time != "" ->
        reminder_due?(log, end_time)

      _ ->
        # Legacy fallback: 9h after check-in. Matches the pre-refactor
        # behaviour for shifts without an explicit end_time on file.
        elapsed = DateTime.diff(DateTime.utc_now(), log.check_in_at, :second)
        elapsed >= 9 * 3600
    end
  end

  # `check_shift_window/3` was extracted from should_remind?/1 above so
  # we can do the day-of-week + holiday guard before consulting shifts.
  # See should_remind?/1 for the entry point.

  defp reminder_due?(%AttendanceLog{check_in_at: check_in_utc, work_date: work_date}, end_time_str) do
    case parse_hhmm(end_time_str) do
      nil ->
        false

      end_minutes ->
        # "Today's shift end" in IST — anchored to the work_date the
        # check-in landed on, not today's date. Important for the
        # evening shift where check-in is May 16 but end_time math
        # crosses midnight.
        end_ist =
          DateTime.new!(work_date, ~T[00:00:00], "Etc/UTC")
          |> DateTime.add(end_minutes * 60, :second)
          |> DateTime.add(-@ist_offset_seconds, :second)

        reminder_at_utc =
          DateTime.add(end_ist, @reminder_delay_minutes * 60, :second)

        DateTime.compare(DateTime.utc_now(), reminder_at_utc) != :lt and
          DateTime.compare(check_in_utc, reminder_at_utc) == :lt
    end
  end

  defp parse_hhmm(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m] ->
        with {hh, ""} <- Integer.parse(h), {mm, ""} <- Integer.parse(m) do
          hh * 60 + mm
        else
          _ -> nil
        end

      _ ->
        nil
    end
  end

  defp parse_hhmm(_), do: nil

  defp remind!(%AttendanceLog{} = log) do
    user = log.employee && log.employee.user
    company_id = log.employee && log.employee.company_id
    elapsed_hours = round(DateTime.diff(DateTime.utc_now(), log.check_in_at, :second) / 3600)

    if user && user.id && company_id do
      Notifications.checkout_reminder(user.id, company_id, log.id, elapsed_hours)
    end

    log
    |> Ecto.Changeset.change(
      forgot_checkout_reminded_at:
        DateTime.utc_now() |> DateTime.truncate(:second)
    )
    |> Repo.update()
  end
end
