defmodule Payroll.Attendance.LeaveBalance do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_balances" do
    field :year, :integer
    field :balance, :decimal
    field :employee_id, :id
    field :leave_type_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(leave_balance, attrs) do
    leave_balance
    |> cast(attrs, [:year, :balance])
    |> validate_required([:year, :balance])
  end
end
