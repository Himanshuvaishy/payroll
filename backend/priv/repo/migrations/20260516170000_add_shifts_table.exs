defmodule Payroll.Repo.Migrations.AddShiftsTable do
  use Ecto.Migration

  @moduledoc """
  Per-company shift definitions. Replaces the hardcoded
  morning / evening / tech / ops codes scattered across the backend
  and UI with a database-driven list that admin can edit, rename,
  add to, and soft-delete.

  Each row owns three timings:
    * start_time      — official shift start (HH:MM IST)
    * late_after_time — anyone checking in past this lands in
                        pending-review
    * end_time        — official shift end; drives the
                        forgot-checkout reminder (end + 1h) and the
                        auto-checkout cron (end + 3h)

  `code` is the stable identifier referenced by `employees.shift`.
  Existing employees already carry the four default codes
  (morning / evening / tech / ops); we seed those rows for every
  company in this migration so the FK relationship is satisfied
  from day one without an employee-side backfill.

  `active=false` is soft-delete — the row stays around for audit
  history (payslip snapshots etc.) but the UI hides it and admin
  can no longer assign new employees to it.
  """

  def change do
    create table(:shifts) do
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :code, :string, null: false
      add :name, :string, null: false
      add :emoji, :string
      add :start_time, :string, null: false
      add :late_after_time, :string, null: false
      add :end_time, :string, null: false
      add :sort_order, :integer, null: false, default: 0
      add :active, :boolean, null: false, default: true

      timestamps(type: :utc_datetime)
    end

    create unique_index(:shifts, [:company_id, :code])
    create index(:shifts, [:company_id, :active])

    # Seed the four defaults for every existing company. New companies
    # will get the same seed via Payroll.Shifts.seed_defaults/1 on
    # creation — see the matching call in Payroll.Accounts.create_company.
    execute(
      """
      INSERT INTO shifts (company_id, code, name, emoji, start_time, late_after_time, end_time, sort_order, active, inserted_at, updated_at)
      SELECT c.id, 'morning',  'Kitchen AM', '🌅', COALESCE(c.morning_start_time,  '07:00'), COALESCE(c.morning_late_after_time,  '07:15'), '15:00', 1, true, NOW(), NOW() FROM companies c
      UNION ALL
      SELECT c.id, 'evening',  'Kitchen PM', '🌙', COALESCE(c.evening_start_time,  '15:00'), COALESCE(c.evening_late_after_time,  '15:15'), '23:59', 2, true, NOW(), NOW() FROM companies c
      UNION ALL
      SELECT c.id, 'tech',     'Tech team',  '💻', COALESCE(c.tech_start_time,     '09:00'), COALESCE(c.tech_late_after_time,     '09:15'), '18:00', 3, true, NOW(), NOW() FROM companies c
      UNION ALL
      SELECT c.id, 'ops',      'Ops team',   '📊', COALESCE(c.ops_start_time,      '09:00'), COALESCE(c.ops_late_after_time,      '09:15'), '18:00', 4, true, NOW(), NOW() FROM companies c;
      """,
      """
      DELETE FROM shifts WHERE code IN ('morning', 'evening', 'tech', 'ops');
      """
    )
  end
end
