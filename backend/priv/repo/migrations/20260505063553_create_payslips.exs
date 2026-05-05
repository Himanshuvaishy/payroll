defmodule Payroll.Repo.Migrations.CreatePayslips do
  use Ecto.Migration

  def change do
    create table(:payslips) do
      add :gross, :decimal
      add :deductions, :decimal
      add :net, :decimal
      add :pdf_path, :string
      add :snapshot, :map
      add :pay_run_id, references(:pay_runs, on_delete: :nothing)
      add :employee_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:payslips, [:pay_run_id])
    create index(:payslips, [:employee_id])
  end
end
