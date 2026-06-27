defmodule Payroll.Attendance.LeaveBalanceAdjustment do
  @moduledoc """
  A manual leave-balance correction for one employee + leave type. `days` is
  signed — positive grants extra days, negative deducts. The per-type sum is
  folded into the DISPLAYED balance (Attendance.monthly_usage + the leave
  policy view); it does not gate leave creation (no quota guard is enforced
  there). Per Himanshu 2026-06-25.
  """
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_balance_adjustments" do
    field :days, :decimal
    field :reason, :string
    field :created_by_user_id, :id

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :leave_type, Payroll.Attendance.LeaveType

    timestamps(type: :utc_datetime)
  end

  def changeset(adj, attrs) do
    adj
    |> cast(attrs, [:employee_id, :leave_type_id, :days, :reason, :created_by_user_id])
    |> validate_required([:employee_id, :leave_type_id, :days])
  end
end
