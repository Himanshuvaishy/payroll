defmodule Payroll.Repo.Migrations.AddUniqueMembershipIndex do
  use Ecto.Migration

  def change do
    create unique_index(:memberships, [:company_id, :user_id])
    create unique_index(:employees, [:company_id, :employee_code])
  end
end
