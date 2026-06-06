defmodule Payroll.Repo.Migrations.AddPayrollLinkToThnApplications do
  @moduledoc """
  Adds Hire to Onboard handoff columns on thn_applications.

  When a candidate is marked as joined via the ATS, we record the
  matching payroll employee ID, their code, and the join timestamp so
  the payroll-side employee detail page can surface ATS history.
  """
  use Ecto.Migration

  def change do
    alter table(:thn_applications) do
      add :payroll_employee_id, :bigint
      add :payroll_employee_code, :string
      add :joined_at, :utc_datetime
    end

    create index(:thn_applications, [:payroll_employee_id],
             name: :thn_applications_payroll_employee_id_index
           )
  end
end
