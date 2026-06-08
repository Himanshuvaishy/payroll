defmodule Payroll.Repo.Migrations.AddMorningReminderToLeaveRequests do
  @moduledoc """
  Adds the per-day stamp for the new morning leave-reminder cron
  (payroll-leave-morning.timer, fires daily at 07:00 IST). Unlike
  eve_reminder_sent_at which is a one-shot, this is a DATE column
  because multi-day leaves get reminded EVERY morning they're active,
  not just on day 1.

  See Payroll.LeaveReminder.notify_today_active/0.
  """
  use Ecto.Migration

  def change do
    alter table(:leave_requests) do
      add :last_morning_reminder_date, :date
    end
  end
end
