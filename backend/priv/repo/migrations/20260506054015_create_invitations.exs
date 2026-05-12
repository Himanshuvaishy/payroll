defmodule Payroll.Repo.Migrations.CreateInvitations do
  use Ecto.Migration

  def change do
    create table(:invitations) do
      add :token, :string, null: false
      add :email, :string, null: false
      add :name, :string
      add :phone, :string
      add :role, :string, null: false, default: "employee"
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :invited_by_user_id, references(:users, on_delete: :nilify_all)
      add :employee_code, :string
      add :date_of_joining, :date
      add :department_id, references(:departments, on_delete: :nilify_all)
      add :designation_id, references(:designations, on_delete: :nilify_all)
      add :expires_at, :utc_datetime, null: false
      add :accepted_at, :utc_datetime
      add :accepted_user_id, references(:users, on_delete: :nilify_all)
      timestamps(type: :utc_datetime)
    end

    create unique_index(:invitations, [:token])
    create index(:invitations, [:email])
    create index(:invitations, [:company_id])
  end
end
