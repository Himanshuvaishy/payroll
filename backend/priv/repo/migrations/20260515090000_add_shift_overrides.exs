defmodule Payroll.Repo.Migrations.AddShiftOverrides do
  use Ecto.Migration

  @moduledoc """
  Per-day shift override for an employee.

  Default flow: kitchen staff are assigned a permanent shift on
  `employees.shift` (morning or evening). Sometimes the admin needs
  to flip one person for a single day — e.g. Atul covers a sick
  evening shift on 2026-05-16, but is back on morning the day after.

  This table is the override layer. If a row exists for an employee
  on a date, the effective shift for that date is the override's
  value; otherwise it falls back to `employees.shift`.

  Unique on (employee_id, date) — one shift per person per day.
  """

  def change do
    create table(:shift_overrides) do
      add :employee_id, references(:employees, on_delete: :delete_all), null: false
      add :date, :date, null: false
      add :shift, :string, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:shift_overrides, [:employee_id, :date])
    create index(:shift_overrides, [:date])
  end
end
