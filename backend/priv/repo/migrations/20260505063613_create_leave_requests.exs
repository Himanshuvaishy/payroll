defmodule Payroll.Repo.Migrations.CreateLeaveRequests do
  use Ecto.Migration

  def change do
    create table(:leave_requests) do
      add :start_date, :date
      add :end_date, :date
      add :days, :decimal
      add :status, :string
      add :reason, :text
      add :employee_id, references(:employees, on_delete: :nothing)
      add :leave_type_id, references(:leave_types, on_delete: :nothing)
      add :approver_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:leave_requests, [:employee_id])
    create index(:leave_requests, [:leave_type_id])
    create index(:leave_requests, [:approver_id])
  end
end
