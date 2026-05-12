defmodule Payroll.Attendance.LeaveRequest do
  use Ecto.Schema
  import Ecto.Changeset

  schema "leave_requests" do
    field :start_date, :date
    field :end_date, :date
    field :days, :decimal
    field :status, :string, default: "pending"
    field :reason, :string
    field :lop_days, :decimal, default: Decimal.new(0)
    field :reminder_sent_at, :utc_datetime

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :leave_type, Payroll.Attendance.LeaveType
    belongs_to :approver, Payroll.HR.Employee, foreign_key: :approver_id

    timestamps(type: :utc_datetime)
  end

  def changeset(r, attrs) do
    r
    |> cast(attrs, [
      :employee_id,
      :leave_type_id,
      :approver_id,
      :start_date,
      :end_date,
      :days,
      :status,
      :reason,
      :lop_days,
      :reminder_sent_at
    ])
    |> validate_required([:employee_id, :leave_type_id, :start_date, :end_date])
    |> validate_inclusion(:status, ~w(pending approved rejected cancelled))
    |> validate_dates()
    |> validate_positive_days()
  end

  defp validate_dates(changeset) do
    start_d = get_field(changeset, :start_date)
    end_d = get_field(changeset, :end_date)

    if is_struct(start_d, Date) and is_struct(end_d, Date) and Date.compare(end_d, start_d) == :lt do
      add_error(changeset, :end_date, "must be on or after the start date")
    else
      changeset
    end
  end

  defp validate_positive_days(changeset) do
    case get_field(changeset, :days) do
      %Decimal{} = d ->
        if Decimal.compare(d, Decimal.new(0)) == :gt do
          changeset
        else
          add_error(changeset, :days, "must be positive")
        end

      _ ->
        changeset
    end
  end
end
