defmodule Payroll.Repo.Migrations.CreateEmployees do
  use Ecto.Migration

  def change do
    create table(:employees) do
      add :employee_code, :string
      add :date_of_joining, :date
      add :date_of_birth, :date
      add :gender, :string
      add :pan, :string
      add :aadhaar_last4, :string
      add :bank_account_last4, :string
      add :ifsc, :string
      add :status, :string
      add :company_id, references(:companies, on_delete: :nothing)
      add :user_id, references(:users, on_delete: :nothing)
      add :department_id, references(:departments, on_delete: :nothing)
      add :designation_id, references(:designations, on_delete: :nothing)
      add :manager_id, references(:employees, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:employees, [:company_id])
    create index(:employees, [:user_id])
    create index(:employees, [:department_id])
    create index(:employees, [:designation_id])
    create index(:employees, [:manager_id])
  end
end
