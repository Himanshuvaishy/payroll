defmodule Payroll.Repo.Migrations.CreateThnCareerLevels do
  use Ecto.Migration

  # Applied on prod via Repo.query! (running app's pool) + recorded in
  # schema_migrations; this file keeps repo history honest / lets a fresh
  # DB build the table. Per Himanshu 2026-06-26.
  def change do
    create table(:thn_career_levels, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :position, :integer, null: false, default: 0
      add :title, :string, null: false
      add :abbr, :string
      add :salary, :string
      add :experience, :string
      add :created_by_user_id, :binary_id
      timestamps(type: :utc_datetime)
    end

    create index(:thn_career_levels, [:position])
  end
end
