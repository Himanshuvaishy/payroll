defmodule Payroll.Repo.Migrations.AddLopDaysToLeaveRequests do
  use Ecto.Migration

  def change do
    alter table(:leave_requests) do
      add :lop_days, :decimal, precision: 6, scale: 2, default: 0
    end
  end
end
