defmodule Payroll.Repo.Migrations.CreateDesignations do
  use Ecto.Migration

  def change do
    create table(:designations) do
      add :title, :string
      add :level, :integer
      add :company_id, references(:companies, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:designations, [:company_id])
  end
end
