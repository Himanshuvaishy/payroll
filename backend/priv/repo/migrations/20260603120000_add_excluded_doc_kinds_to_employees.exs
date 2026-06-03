defmodule Payroll.Repo.Migrations.AddExcludedDocKindsToEmployees do
  use Ecto.Migration

  @moduledoc """
  Per-employee opt-out list for the verification-documents checklist.
  Admins can mark a specific document kind as "not required for this
  employee" (e.g. a fresher won't have salary slips or experience
  letters). The kind stays out of the "Submitted X / Required Y"
  count so the dashboard reads honestly.

  Stored as a Postgres text[] for cheap lookup; values must be one of
  the kinds in the SELECTABLE_KINDS list in
  frontend/src/app/(app)/documents/page.tsx (pan, aadhaar, bank,
  resume, tenth, twelfth, degree, internship, ojt, offer, salary,
  experience). Defaulting to an empty array means existing employees
  are unchanged — they require everything, same as before.
  """

  def change do
    alter table(:employees) do
      add :excluded_doc_kinds, {:array, :string}, default: [], null: false
    end
  end
end
