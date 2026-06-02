defmodule Payroll.Repo.Migrations.AddHrTemplates do
  use Ecto.Migration

  @moduledoc """
  HR message templates — onboarding, trial invites, resignation flow,
  cold outreach, etc. Body holds Markdown-flavoured text with
  `{{merge.field}}` placeholders the controller resolves at send time.

  Categories (seeded from Om's HR_Templates.pdf):
    joining   — joining shift timings + bank/Aadhaar collection
    trial     — food trial invite (incl. 2 PM and 3 PM variants)
    exit      — resignation acknowledgement + relieving letter copy
    outreach  — cold outreach to culinary institutes / college
                placement cells
    candidate — initial "you're shortlisted" message

  Unique on (company_id, code) so each company can edit its own copy
  without colliding with the seeded defaults.
  """

  def change do
    create table(:hr_templates) do
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :code, :string, null: false
      add :title, :string, null: false
      add :category, :string, null: false
      add :body, :text, null: false
      add :channel, :string, null: false, default: "any"
      add :active, :boolean, null: false, default: true
      timestamps()
    end

    create unique_index(:hr_templates, [:company_id, :code])
    create index(:hr_templates, [:company_id, :category])
  end
end
