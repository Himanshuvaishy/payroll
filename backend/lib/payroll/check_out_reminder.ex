defmodule Payroll.CheckOutReminder do
  @moduledoc """
  Periodic reminder: pings any employee who checked in but forgot to
  check out, once their shift end + 1-hour grace has elapsed.

  Triggered from a systemd timer every 30 minutes during waking hours
  (e.g. 09:00 → 23:30 IST). Idempotent — once a reminder fires for a
  given `attendance_log`, we stamp `forgot_checkout_reminded_at` so
  the next tick skips that row.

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
    # Pull every "still on the clock" log from the last 24 hours.
    # 24h cap prevents us from ever pinging for ancient half-open rows
    # (e.g. someone who left without checking out a week ago).
    cutoff_recent = DateTime.utc_now() |> DateTime.add(-24 * 3600, :second)

    candidates =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        left_join: u in User, on: u.id == e.user_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            is_nil(al.forgot_checkout_reminded_at) and
            al.check_in_at >= ^cutoff_recent and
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
end
