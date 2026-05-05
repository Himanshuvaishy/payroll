defmodule Payroll.Repo.Migrations.CreatePayRuns do
  use Ecto.Migration

  def change do
    create table(:pay_runs) do
      add :period_start, :date
      add :period_end, :date
      add :status, :string
      add :locked_at, :utc_datetime
      add :paid_at, :utc_datetime
      add :company_id, references(:companies, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:pay_runs, [:company_id])
  end
end
