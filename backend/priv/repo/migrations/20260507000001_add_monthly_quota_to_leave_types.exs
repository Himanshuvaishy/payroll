defmodule Payroll.Repo.Migrations.AddMonthlyQuotaToLeaveTypes do
  use Ecto.Migration

  def change do
    alter table(:leave_types) do
      add :monthly_quota, :decimal, precision: 10, scale: 2
    end
  end
end
