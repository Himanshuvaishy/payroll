defmodule Payroll.Repo.Migrations.AddLateAfterAtCheckInToAttendanceLogs do
  @moduledoc """
  Stamps each attendance log with the `late_after_time` cutoff that
  was in effect at the moment of check-in, so later edits to a shift's
  cutoff — or the per-day event-shift override mechanism — never
  retroactively re-judge whether a historical check-in was "late".

  Before this column existed, the late report + Dashboard.late?/2
  recomputed lateness against the CURRENT shifts table on every read,
  so editing Kitchen AM's late_after from 07:15 to 08:15 silently
  flipped every old 07:20-checkin from "late" to "on time". Shashank
  hit this 2026-05-28.

  Backfill on existing rows uses the effective shift's CURRENT cutoff
  (best effort — we don't have shift cutoff history). After this
  migration, future shifts-table edits cannot move any existing late
  marks.
  """
  use Ecto.Migration

  def up do
    alter table(:attendance_logs) do
      add :late_after_at_check_in, :string, size: 5
    end

    # Backfill: effective shift for each log = per-day override if
    # one exists for (employee, work_date), else the employee's
    # default shift. Look up that shift's CURRENT late_after_time and
    # freeze it onto the log.
    execute("""
    UPDATE attendance_logs al
    SET late_after_at_check_in = COALESCE(
      (SELECT s.late_after_time
         FROM shift_overrides so
         JOIN employees e ON e.id = al.employee_id
         JOIN shifts s ON s.code = so.shift
                      AND s.company_id = e.company_id
                      AND s.active = true
        WHERE so.employee_id = al.employee_id
          AND so.date = al.work_date
        LIMIT 1),
      (SELECT s.late_after_time
         FROM employees e
         JOIN shifts s ON s.code = e.shift
                      AND s.company_id = e.company_id
                      AND s.active = true
        WHERE e.id = al.employee_id
        LIMIT 1)
    )
    WHERE late_after_at_check_in IS NULL
    """)
  end

  def down do
    alter table(:attendance_logs) do
      remove :late_after_at_check_in
    end
  end
end
