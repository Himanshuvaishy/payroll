defmodule Payroll.Repo.Migrations.ExtendReimbursements do
  use Ecto.Migration

  def change do
    # Predefined reimbursement categories per company. Replaces the
    # free-text `category` string on claims with a real foreign key so
    # admins can curate the list (rename / disable / add).
    create table(:reimbursement_types) do
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :name, :string, null: false
      add :code, :string, null: false
      add :active, :boolean, null: false, default: true

      timestamps(type: :utc_datetime)
    end

    create unique_index(:reimbursement_types, [:company_id, :code])
    create index(:reimbursement_types, [:company_id, :active])

    # Receipt files (image / PDF) attached to a claim. We keep this
    # separate from the existing `documents` table because (a) claims
    # don't fit the employee-KYC kind enum and (b) we want claim deletes
    # to cascade attachments cleanly.
    create table(:claim_attachments) do
      add :claim_id, references(:claims, on_delete: :delete_all), null: false
      add :title, :string, null: false
      add :path, :string, null: false
      add :mime, :string, null: false
      add :size_bytes, :integer, null: false

      timestamps(type: :utc_datetime)
    end

    create index(:claim_attachments, [:claim_id])

    alter table(:claims) do
      add :expense_date, :date
      add :reimbursement_type_id, references(:reimbursement_types, on_delete: :nilify_all)
      add :approved_at, :utc_datetime
      add :rejected_at, :utc_datetime
      add :paid_at, :utc_datetime
      add :reject_reason, :string
    end

    create index(:claims, [:reimbursement_type_id])

    # Backfill: seed the seven default categories for every existing
    # company so the dropdown isn't empty on day one. The same set is
    # used for new companies via Accounts.seed_default_reimbursement_types/1.
    flush()

    {:ok, %{rows: rows}} = Ecto.Adapters.SQL.query(Payroll.Repo, "SELECT id FROM companies", [])
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    defaults = [
      {"food", "Food"},
      {"fuel", "Fuel"},
      {"hotel", "Hotel & Accommodation"},
      {"medical", "Medical"},
      {"other", "Other"},
      {"telephone", "Telephone"},
      {"travel", "Travel"}
    ]

    Enum.each(rows, fn [company_id] ->
      Enum.each(defaults, fn {code, name} ->
        Ecto.Adapters.SQL.query!(
          Payroll.Repo,
          """
          INSERT INTO reimbursement_types (company_id, name, code, active, inserted_at, updated_at)
          VALUES ($1, $2, $3, true, $4, $4)
          ON CONFLICT (company_id, code) DO NOTHING
          """,
          [company_id, name, code, now]
        )
      end)
    end)
  end
end
