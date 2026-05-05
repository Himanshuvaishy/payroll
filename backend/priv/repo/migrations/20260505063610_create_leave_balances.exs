defmodule Payroll.Repo.Migrations.CreateLeaveBalances do
  use Ecto.Migration

  def change do
    create table(:leave_balances) do
      add :year, :integer
      add :balance, :decimal
      add :employee_id, references(:employees, on_delete: :nothing)
      add :leave_type_id, references(:leave_types, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:leave_balances, [:employee_id])
    create index(:leave_balances, [:leave_type_id])
  end
end
