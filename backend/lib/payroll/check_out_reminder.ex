defmodule Payroll.CheckOutReminder do
  @moduledoc """
  Periodic reminder: pings any employee who checked in TODAY but
  hasn't checked out, once their shift end + 1-hour grace has
  elapsed.

  Triggered from a systemd timer every 30 minutes during waking hours
  (e.g. 09:00 → 23:30 IST). Two safeguards keep this to exactly one
  ping per employee per day:

    1. Candidate query is scoped to `work_date == today_ist`. Stale
       rows from yesterday or earlier are ignored — pinging the day
       after the fact is annoying and looks broken to the employee.
    2. Once a reminder fires, we stamp `forgot_checkout_reminded_at`
       on the row. Subsequent ticks the same day skip it.

  Expected shift durations:
    * morning (Kitchen AM) — 8h workday, ping after 9h elapsed
    * evening (Kitchen PM) — 8h workday, ping after 9h elapsed
    * tech                 — 9h workday, ping after 10h elapsed
    * ops                  — 9h workday, ping after 10h elapsed

  Invoked from the release:

      payroll rpc 'Payroll.CheckOutReminder.notify_pending()'
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Attendance.AttendanceLog
  alias Payroll.HR.Employee
  alias Payroll.Accounts.User
  alias Payroll.Notifications
  require Logger

  # ping_after_hours/1 — how long after the check-in we wait before
  # nagging the employee.
  defp ping_after_hours("tech"),    do: 10
  defp ping_after_hours("ops"),     do: 10
  defp ping_after_hours(_),         do: 9  # morning / evening (8h shift + 1h grace)

  def notify_pending() do
    # Only ping for check-ins from TODAY (IST). Yesterday's half-open
    # rows are stale — pinging at 22h-after is too late to be useful
    # and reads as "the system is broken." The end-of-day cron
    # (close_day) handles ancient rows separately.
    #
    # Combined with `forgot_checkout_reminded_at`, this gives us
    # exactly one ping per employee per day, fired after their shift
    # end + 1h grace has passed.
    today_ist = today_in_ist()

    candidates =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        left_join: u in User, on: u.id == e.user_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            is_nil(al.forgot_checkout_reminded_at) and
            al.work_date == ^today_ist and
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

  defp should_remind?(%AttendanceLog{check_in_at: t, employee: emp}) do
    threshold_secs = ping_after_hours(emp.shift) * 3600
    elapsed = DateTime.diff(DateTime.utc_now(), t, :second)
    elapsed >= threshold_secs
  end

  defp remind!(%AttendanceLog{} = log) do
    user = log.employee && log.employee.user
    company_id = log.employee && log.employee.company_id
    elapsed_hours = round(DateTime.diff(DateTime.utc_now(), log.check_in_at, :second) / 3600)

    if user && user.id && company_id do
      Notifications.checkout_reminder(user.id, company_id, log.id, elapsed_hours)
    end

    # Stamp the row regardless (even if user has no notification
    # channel) so we don't keep retrying every 30 min for a record
    # with no deliverable target.
    log
    |> Ecto.Changeset.change(
      forgot_checkout_reminded_at:
        DateTime.utc_now() |> DateTime.truncate(:second)
    )
    |> Repo.update()
  end

  # IST = UTC + 5:30. We add the offset to UTC-now and take the date
  # to get the *calendar day* currently in progress in India, which
  # is what `attendance_logs.work_date` is keyed on.
  defp today_in_ist do
    DateTime.utc_now()
    |> DateTime.add(19_800, :second)
    |> DateTime.to_date()
  end
end
