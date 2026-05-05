defmodule Payroll.Repo.Migrations.CreateItDeclarations do
  use Ecto.Migration

  def change do
    create table(:it_declarations) do
      add :financial_year, :string
      add :regime, :string
      add :status, :string
      add :total_claimed, :decimal
      add :employee_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:it_declarations, [:employee_id])
  end
end
