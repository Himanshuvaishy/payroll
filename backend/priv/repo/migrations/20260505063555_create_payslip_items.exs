defmodule Payroll.Repo.Migrations.CreatePayslipItems do
  use Ecto.Migration

  def change do
    create table(:payslip_items) do
      add :code, :string
      add :label, :string
      add :kind, :string
      add :amount, :decimal
      add :payslip_id, references(:payslips, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:payslip_items, [:payslip_id])
  end
end
