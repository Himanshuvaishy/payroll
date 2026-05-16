defmodule Payroll.Repo.Migrations.AddFinanceContacts do
  use Ecto.Migration

  def change do
    # Per-company list of people on the finance / accounts team who get
    # auto-pinged on WhatsApp/SMS when an admin approves a reimbursement.
    # Plain `phone` (E.164 or local) — name is for display in the admin UI.
    create table(:finance_contacts) do
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :name, :string, null: false
      add :phone, :string, null: false
      add :active, :boolean, null: false, default: true

      timestamps(type: :utc_datetime)
    end

    create index(:finance_contacts, [:company_id, :active])

    # Audit trail: stamp the claim once finance has been notified. The
    # phones array records WHO was pinged so the admin can verify which
    # finance contact saw it. Doesn't track delivery success — that's in
    # the Twilio / MSG91 logs.
    alter table(:claims) do
      add :shared_with_finance_at, :utc_datetime
      add :shared_with_finance_phones, {:array, :string}, default: []
    end
  end
end
