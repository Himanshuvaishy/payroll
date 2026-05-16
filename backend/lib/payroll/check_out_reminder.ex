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
    candidates =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        left_join: u in User, on: u.id == e.user_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            is_nil(al.forgot_checkout_reminded_at) and
            e.status == "active",
        preload: [employee: {e, user: u}]
      )
      |> Repo.all()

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

  defp should_remind?(%AttendanceLog{employee: emp} = log) do
    company_id = emp && emp.company_id
    shift_code = emp && emp.shift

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
