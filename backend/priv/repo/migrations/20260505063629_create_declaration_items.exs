defmodule Payroll.Repo.Migrations.CreateDeclarationItems do
  use Ecto.Migration

  def change do
    create table(:declaration_items) do
      add :section, :string
      add :label, :string
      add :amount, :decimal
      add :proof_path, :string
      add :it_declaration_id, references(:it_declarations, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:declaration_items, [:it_declaration_id])
  end
end
