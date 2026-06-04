defmodule Payroll.Repo.Migrations.AddExitChecklistToEmployees do
  use Ecto.Migration

  @moduledoc """
  Per-employee Exit Process checklist state.

  When an employee is marked resigned/terminated, the admin
  employee-detail page surfaces a 6-step "Employee Exit Process"
  checklist (resignation → notice & handover → access removal →
  asset collection → exit interview → F&F settlement). Each step
  has multiple checkable items.

  We store the WHOLE checklist as a jsonb blob — one row per
  employee, no audit log. The frontend ships a default template
  (matches SOP-01 v1.0 from HR Operations); the DB just remembers
  what's been ticked off and any edits the admin made to the
  text. Empty `{}` means "show the default template, nothing
  saved yet".

  Shape (frontend-defined, NOT validated by Ecto):
    {
      "steps": [
        {
          "id": "step-1",
          "title": "STEP 1: EMPLOYEE RESIGNATION",
          "items": [
            { "id": "i-1-1", "text": "...", "checked": false }
          ]
        }, ...
      ]
    }

  Added 2026-06-04 per Himanshu: ex-employee profile should show
  the exit checklist (from his SOP PDF) with editable items +
  checkboxes for tracking handover progress.
  """

  def change do
    alter table(:employees) do
      add :exit_checklist, :map, default: %{}, null: false
    end
  end
end
