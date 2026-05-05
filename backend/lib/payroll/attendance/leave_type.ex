defmodule Payroll.Attendance.LeaveType do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_types" do
    field :name, :string
    field :code, :string
    field :annual_quota, :decimal
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(leave_type, attrs) do
    leave_type
    |> cast(attrs, [:name, :code, :annual_quota])
    |> validate_required([:name, :code, :annual_quota])
  end
end
