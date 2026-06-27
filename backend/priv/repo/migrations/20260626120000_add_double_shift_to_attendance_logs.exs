defmodule Payroll.Repo.Migrations.AddDoubleShiftToAttendanceLogs do
  use Ecto.Migration

  # Applied on prod via Repo.query! (running app's pool) + recorded in
  # schema_migrations; this file keeps the repo/migration history honest
  # and lets a fresh DB build the column. Per Himanshu 2026-06-26.
  def change do
    alter table(:attendance_logs) do
      add :double_shift, :boolean, null: false, default: false
    end
  end
end
