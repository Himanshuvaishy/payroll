defmodule Payroll.Repo.Migrations.AddRemindersAndSettings do
  use Ecto.Migration

  def change do
    alter table(:leave_requests) do
      add :reminder_sent_at, :utc_datetime
    end

    alter table(:companies) do
      # Local time-of-day strings, e.g. "09:30" — interpreted in IST.
      add :work_start_time, :string, default: "09:30"
      # Anything after this counts as "late" (mark only)
      add :late_after_time, :string, default: "10:00"
    end
  end
end
