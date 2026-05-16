defmodule Payroll.Repo.Migrations.AddDetailsToClaims do
  use Ecto.Migration

  def change do
    # Per-category structured fields (meal type for Food, from/to for
    # Travel, etc). Stored as jsonb so we don't need a new table per
    # category. Frontend renders the right sub-form keyed by the
    # selected reimbursement_type.code; admins can grep / filter on
    # these later via the JSON operators.
    alter table(:claims) do
      add :details, :map, default: %{}, null: false
    end
  end
end
