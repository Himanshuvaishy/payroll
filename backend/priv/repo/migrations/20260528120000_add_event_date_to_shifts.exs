defmodule Payroll.Repo.Migrations.AddEventDateToShifts do
  @moduledoc """
  Adds `event_date` to `shifts` so a one-day "event shift" can be
  distinguished from a regular recurring shift.

   * NULL  → regular daily shift (Kitchen AM, Kitchen PM, Tech, Ops…)
   * set   → one-day-only shift valid ONLY on that calendar date.

  Per-employee assignment is still via the existing `shift_overrides`
  table — the only thing this column does is mark a shift as ephemeral
  so it's filtered out of the regular shift picker / Daily Attendance
  shift columns.

  Backwards compatible: column is NULL by default, so every existing
  shift row keeps its current behaviour. No data migration needed.
  """
  use Ecto.Migration

  def change do
    alter table(:shifts) do
      add :event_date, :date
    end

    # Partial index so "list event shifts on date X" queries are
    # cheap and the index stays small (only event rows, not every
    # regular shift). Composite with company_id since every lookup
    # is multi-tenant scoped.
    create index(:shifts, [:company_id, :event_date],
             where: "event_date IS NOT NULL",
             name: :shifts_company_id_event_date_index)
  end
end
