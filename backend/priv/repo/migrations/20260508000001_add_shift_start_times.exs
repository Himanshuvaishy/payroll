defmodule Payroll.Repo.Migrations.AddShiftStartTimes do
  use Ecto.Migration

  def change do
    alter table(:companies) do
      add :morning_start_time, :string, default: "07:00"
      add :evening_start_time, :string, default: "14:00"
    end

    # Bump existing companies' late-after times to a 1-hour window so the
    # attendance enforcement matches the new shift-start defaults.
    execute(
      "UPDATE companies SET morning_late_after_time = '08:00' WHERE morning_late_after_time = '07:15'",
      ""
    )

    execute(
      "UPDATE companies SET evening_late_after_time = '15:00' WHERE evening_late_after_time = '14:15'",
      ""
    )
  end
end
