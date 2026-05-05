defmodule Payroll.Attendance.LeaveRequest do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_requests" do
    field :start_date, :date
    field :end_date, :date
    field :days, :decimal
    field :status, :string
    field :reason, :string
    field :employee_id, :id
    field :leave_type_id, :id
    field :approver_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(leave_request, attrs) do
    leave_request
    |> cast(attrs, [:start_date, :end_date, :days, :status, :reason])
    |> validate_required([:start_date, :end_date, :days, :status, :reason])
  end
end
