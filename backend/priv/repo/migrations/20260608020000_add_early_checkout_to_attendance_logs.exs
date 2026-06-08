defmodule Payroll.Repo.Migrations.AddEarlyCheckoutToAttendanceLogs do
  @moduledoc """
  Captures the mandatory "why are you leaving early" reason that's
  collected when an employee tries to check out before the 8-hour
  minimum. Surfaced in attendance history + admin SMS so Divya can
  spot a pattern of short days without trawling the dashboard.

  Schema:
    early_checkout_reason :string — free text supplied by employee
                                    (min 3 chars enforced server-side)
    early_checkout_hours :decimal — minutes-precision hours worked at
                                    check-out time; frozen so future
                                    schema changes can't retroactively
                                    revise what "early" meant on the day

  Both nullable so historical rows + ordinary on-time checkouts stay
  unaffected.
  """
  use Ecto.Migration

  def change do
    alter table(:attendance_logs) do
      add :early_checkout_reason, :string
      add :early_checkout_hours, :decimal, precision: 5, scale: 2
    end
  end
end
