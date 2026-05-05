defmodule Payroll.Repo.Migrations.CreateDocuments do
  use Ecto.Migration

  def change do
    create table(:documents) do
      add :owner_type, :string
      add :owner_id, :integer
      add :kind, :string
      add :title, :string
      add :path, :string
      add :mime, :string
      add :size_bytes, :integer
      add :company_id, references(:companies, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:documents, [:company_id])
  end
end
