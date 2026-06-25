defmodule Payroll.Repo.Migrations.AddCategoryToThnInstitutes do
  use Ecto.Migration

  # Institutes directory gained a second category ("engineering") alongside
  # the original "culinary" (hospitality/IHM) list, surfaced as tabs on the
  # Institutes page. All pre-existing rows default to "culinary".
  #
  # NOTE: on prod + staging this column was added directly via psql
  # (ADD COLUMN IF NOT EXISTS) and this version was recorded in
  # schema_migrations; add_if_not_exists keeps a fresh `mix ecto.migrate`
  # (e.g. local dev) idempotent.
  def change do
    alter table(:thn_institutes) do
      add_if_not_exists :category, :string, null: false, default: "culinary"
    end
  end
end
