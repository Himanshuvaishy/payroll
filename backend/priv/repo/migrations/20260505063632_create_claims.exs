defmodule Payroll.Repo.Migrations.CreateClaims do
  use Ecto.Migration

  def change do
    create table(:claims) do
      add :category, :string
      add :amount, :decimal
      add :status, :string
      add :description, :text
      add :employee_id, references(:employees, on_delete: :nothing)
      add :approver_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:claims, [:employee_id])
    create index(:claims, [:approver_id])
  end
end
