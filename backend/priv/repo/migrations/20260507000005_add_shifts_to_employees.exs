defmodule Payroll.Repo.Migrations.AddShiftsToEmployees do
  use Ecto.Migration

  def change do
    alter table(:employees) do
      add :shift, :string, default: "morning"
    end

    alter table(:companies) do
      # When an employee belongs to "morning" shift they're late after this:
      add :morning_late_after_time, :string, default: "07:15"
      # Same for "evening":
      add :evening_late_after_time, :string, default: "14:15"
    end
  end
end
