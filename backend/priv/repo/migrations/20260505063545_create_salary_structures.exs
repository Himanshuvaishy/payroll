defmodule Payroll.Repo.Migrations.CreateSalaryStructures do
  use Ecto.Migration

  def change do
    create table(:salary_structures) do
      add :effective_from, :date
      add :ctc_annual, :decimal
      add :currency, :string
      add :employee_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:salary_structures, [:employee_id])
  end
end
