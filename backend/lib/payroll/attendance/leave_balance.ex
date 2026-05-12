defmodule Payroll.Attendance.LeaveBalance do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_balances" do
    field :year, :integer
    field :balance, :decimal

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :leave_type, Payroll.Attendance.LeaveType

    timestamps(type: :utc_datetime)
  end

  def changeset(b, attrs) do
    b
    |> cast(attrs, [:employee_id, :leave_type_id, :year, :balance])
    |> validate_required([:employee_id, :leave_type_id, :year, :balance])
  end
end
