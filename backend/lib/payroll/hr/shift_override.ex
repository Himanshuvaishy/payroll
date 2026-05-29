defmodule Payroll.HR.ShiftOverride do
  @moduledoc """
  Single-day shift assignment that supersedes `employees.shift` for
  the row's date.

  Created from the Daily Attendance screen when an admin needs to
  temporarily move someone between morning / evening (or any other
  shift) without permanently changing their default.

  Resolution rule (see `Payroll.HR.shift_for_date/2`):

      shift(emp, date) =
        case ShiftOverride row for (emp, date) do
          %ShiftOverride{shift: s} -> s
          nil                      -> emp.shift  # default
        end
  """

  use Ecto.Schema
  import Ecto.Changeset

  # Legacy seed of stock shift codes — kept so callers asking
  # `ShiftOverride.valid_shifts/0` for "the four built-ins" still get a
  # sensible answer. NOT used to gate the changeset anymore — see the
  # changeset comment for why.
  @valid_shifts ~w(morning evening tech ops)

  schema "shift_overrides" do
    field :date, :date
    field :shift, :string

    belongs_to :employee, Payroll.HR.Employee

    timestamps(type: :utc_datetime)
  end

  def changeset(override, attrs) do
    override
    |> cast(attrs, [:employee_id, :date, :shift])
    |> validate_required([:employee_id, :date, :shift])
    # Format-only validation (lowercase letters / digits / underscores).
    # Loosened 2026-05-28 from the hardcoded list of four built-in
    # codes so one-day "event shift" codes (e.g. event_20260530_x7p2)
    # can be assigned via the same overrides table. Downstream lookups
    # (Shifts.get_active_shift/2) fall back to nil if the code doesn't
    # actually exist, so the trust boundary is still safe.
    |> validate_format(:shift, ~r/^[a-z0-9_]+$/,
      message: "must be lowercase letters / digits / underscores only"
    )
    |> unique_constraint([:employee_id, :date],
      name: :shift_overrides_employee_id_date_index,
      message: "an override already exists for this employee on that date"
    )
  end

  def valid_shifts, do: @valid_shifts
end
