defmodule Payroll.Repo.Migrations.CreatePayComponents do
  use Ecto.Migration

  def change do
    create table(:pay_components) do
      add :code, :string
      add :label, :string
      add :kind, :string
      add :amount, :decimal
      add :taxable, :boolean, default: false, null: false
      add :salary_structure_id, references(:salary_structures, on_delete: :nothing)

      timestamps(type: :utc_datetime)
    end

    create index(:pay_components, [:salary_structure_id])
  end
end
