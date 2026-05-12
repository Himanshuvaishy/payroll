defmodule Payroll.Repo.Migrations.CreateAttendanceLogs do
  use Ecto.Migration

  def change do
    create table(:attendance_logs) do
      add :employee_id, references(:employees, on_delete: :delete_all), null: false
      add :check_in_at, :utc_datetime, null: false
      add :check_out_at, :utc_datetime
      add :work_date, :date, null: false
      add :note, :text
      timestamps(type: :utc_datetime)
    end

    create index(:attendance_logs, [:employee_id, :work_date])
    create index(:attendance_logs, [:employee_id, :check_out_at])
  end
end
