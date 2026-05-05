defmodule Payroll.Repo.Migrations.CreateCompanies do
  use Ecto.Migration

  def change do
    create table(:companies) do
      add :name, :string
      add :slug, :string
      add :pan, :string
      add :gstin, :string
      add :country, :string
      add :currency, :string
      add :active, :boolean, default: false, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:companies, [:slug])
  end
end
