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
    |> validate_inclusion(:shift, @valid_shifts,
      message: "must be one of: #{Enum.join(@valid_shifts, ", ")}"
    )
    |> unique_constraint([:employee_id, :date],
      name: :shift_overrides_employee_id_date_index,
      message: "an override already exists for this employee on that date"
    )
  end

  def valid_shifts, do: @valid_shifts
end
