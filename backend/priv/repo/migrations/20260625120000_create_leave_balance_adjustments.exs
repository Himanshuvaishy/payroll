defmodule Payroll.Repo.Migrations.CreateLeaveBalanceAdjustments do
  use Ecto.Migration

  def change do
    create table(:leave_balance_adjustments) do
      add :employee_id, references(:employees, on_delete: :delete_all), null: false
      add :leave_type_id, references(:leave_types, on_delete: :delete_all), null: false
      # Signed: positive grants days, negative deducts.
      add :days, :decimal, null: false
      add :reason, :string
      add :created_by_user_id, references(:users, on_delete: :nilify_all)
      timestamps(type: :utc_datetime)
    end

    create index(:leave_balance_adjustments, [:employee_id])
    create index(:leave_balance_adjustments, [:employee_id, :leave_type_id])
  end
end
