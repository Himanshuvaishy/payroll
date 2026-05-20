defmodule Payroll.Repo.Migrations.AddWeeklyOffDaysToCompanies do
  use Ecto.Migration

  @moduledoc """
  Per-company weekly off days. Stored as a Postgres integer array where
  each element is an ISO weekday (1=Mon … 7=Sun). Default `{7}` keeps
  the existing Sunday-only behaviour for any company that doesn't
  customise it.

  Used by the working-day / holiday calculations across attendance,
  payroll, snapshots, and the leave-day count preview. Before this
  field, Sunday was hardcoded across ~11 callsites; those now read
  from this column via `Payroll.Accounts.Company.weekly_off?/2`.
  """

  def change do
    alter table(:companies) do
      add :weekly_off_days, {:array, :integer}, default: [7], null: false
    end
  end
end
