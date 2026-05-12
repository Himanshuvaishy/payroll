defmodule Payroll.Repo.Migrations.CreateTranslationsCache do
  use Ecto.Migration

  def change do
    create table(:translations_cache, primary_key: false) do
      add :target_lang, :string, primary_key: true, null: false
      # SHA256 hash of source text — keeps PK length predictable so we can
      # safely index it even for very long source strings.
      add :source_hash, :string, primary_key: true, null: false
      add :source_text, :text, null: false
      add :translated_text, :text, null: false

      timestamps(type: :utc_datetime, updated_at: false)
    end
  end
end
