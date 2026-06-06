defmodule Payroll.Repo.Migrations.AddEveReminderSentAtToLeaveRequests do
  use Ecto.Migration

  def change do
    alter table(:leave_requests) do
      # Idempotency stamp for Payroll.LeaveReminder. Set to NOW() the
      # first time the nightly cron sends a "tomorrow off" digest that
      # mentions this leave_request. Cron skips rows where this is
      # not null, so re-running the timer (or running preview against
      # a date that already fired) won't double-ping admins.
      add :eve_reminder_sent_at, :utc_datetime, null: true
    end
  end
end
