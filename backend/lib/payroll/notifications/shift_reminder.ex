defmodule Payroll.Notifications.ShiftReminder do
  use Ecto.Schema
  import Ecto.Changeset

  schema "shift_reminders" do
    # "push" or "sms_fallback" — two rows per employee per day at
    # most. Existence of a row = we tried; delivered_at = we
    # succeeded.
    field :kind, :string
    field :work_date, :date
    field :shift, :string
    field :delivered_at, :utc_datetime
    field :error, :string

    belongs_to :employee, Payroll.HR.Employee

    timestamps(type: :utc_datetime)
  end

  @fields [:employee_id, :work_date, :kind, :shift, :delivered_at, :error]

  def changeset(reminder, attrs) do
    reminder
    |> cast(attrs, @fields)
    |> validate_required([:employee_id, :work_date, :kind])
    |> validate_inclusion(:kind, ~w(push sms_fallback))
    |> unique_constraint([:employee_id, :work_date, :kind])
  end
end
