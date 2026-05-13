defmodule Payroll.Repo.Migrations.AddTechOpsShiftTimes do
  use Ecto.Migration

  def change do
    alter table(:companies) do
      # Tech and Ops were sharing the morning cutoff. Split them out so
      # each team can have its own start time + late window.
      add :tech_start_time, :string, default: "09:00"
      add :tech_late_after_time, :string, default: "09:30"
      add :ops_start_time, :string, default: "09:00"
      add :ops_late_after_time, :string, default: "09:30"
    end
  end
end
