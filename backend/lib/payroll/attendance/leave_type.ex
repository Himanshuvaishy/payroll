defmodule Payroll.Attendance.LeaveType do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_types" do
    field :name, :string
    field :code, :string
    field :annual_quota, :decimal
    field :monthly_quota, :decimal

    belongs_to :company, Payroll.Accounts.Company

    timestamps(type: :utc_datetime)
  end

  def changeset(t, attrs) do
    t
    |> cast(attrs, [:company_id, :name, :code, :annual_quota, :monthly_quota])
    |> validate_required([:company_id, :name, :code])
  end
end
