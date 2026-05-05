defmodule Payroll.Repo.Migrations.CreateLeaveTypes do
  use Ecto.Migration

  def change do
    create table(:leave_types) do
      add :name, :string
      add :code, :string
      add :annual_quota, :decimal
      add :company_id, references(:companies, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:leave_types, [:company_id])
  end
end
