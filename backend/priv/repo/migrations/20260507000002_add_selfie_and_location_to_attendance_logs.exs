defmodule Payroll.Repo.Migrations.AddSelfieAndLocationToAttendanceLogs do
  use Ecto.Migration

  def change do
    alter table(:attendance_logs) do
      add :check_in_selfie_path, :string
      add :check_in_latitude, :float
      add :check_in_longitude, :float
      add :check_in_location_accuracy, :float

      add :check_out_selfie_path, :string
      add :check_out_latitude, :float
      add :check_out_longitude, :float
      add :check_out_location_accuracy, :float
    end
  end
end
