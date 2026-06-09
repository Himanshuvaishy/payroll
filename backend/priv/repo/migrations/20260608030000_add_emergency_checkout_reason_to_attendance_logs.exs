defmodule Payroll.Repo.Migrations.AddEmergencyCheckoutReasonToAttendanceLogs do
  @moduledoc """
  Captures the reason an admin/owner force-closed an attendance row
  for an employee who forgot to tap out themselves. Surfaced in the
  attendance history alongside the check-out time so payroll can
  audit how the row was closed.

  Separate from early_checkout_reason (which is the employee's own
  "leaving before 8h" reason) — emergency_checkout_reason is the
  admin-supplied note when they exercise override authority.
  """
  use Ecto.Migration

  def change do
    alter table(:attendance_logs) do
      add :emergency_checkout_reason, :string, size: 500
    end
  end
end
