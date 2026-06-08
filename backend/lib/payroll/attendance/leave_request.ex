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
    # Stamped by Payroll.LeaveReminder the first time the nightly cron
    # mentions this leave in a "tomorrow off" digest. Re-runs skip rows
    # where this is set, so the timer is idempotent.
    field :eve_reminder_sent_at, :utc_datetime
    # Per-day stamp for the MORNING reminder (07:00 IST). Multi-day
    # leaves get re-reminded each morning they're active, so this
    # records the last date the morning cron mentioned this leave.
    # If equal to today_ist, the cron skips; otherwise it fires +
    # updates this column to today.
    field :last_morning_reminder_date, :date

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
      :reminder_sent_at,
      :eve_reminder_sent_at,
      :last_morning_reminder_date
    ])
    |> validate_required([:employee_id, :leave_type_id, :start_date, :end_date])
    |> validate_inclusion(:status, ~w(pending approved rejected cancelled))
    |> normalize_reason()
    |> validate_dates()
    |> validate_not_backdated()
    |> validate_positive_days()
  end

  # Floor for blank reasons: nil or whitespace-only becomes "Not mentioned"
  # so the admin queue never shows an empty cell. The OTH-needs-reason
  # validation in Payroll.Attendance still enforces a meaningful reason
  # at create time — this only catches the edge cases (admin-marked
  # leaves, legacy inserts) where reason genuinely wasn't supplied.
  defp normalize_reason(changeset) do
    case get_field(changeset, :reason) do
      nil ->
        put_change(changeset, :reason, "Not mentioned")

      r when is_binary(r) ->
        if String.trim(r) == "" do
          put_change(changeset, :reason, "Not mentioned")
        else
          changeset
        end

      _ ->
        changeset
    end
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

  # Backdated leave applications were leaking through the form (the
  # frontend didn't constrain min on the date picker, and the
  # changeset had no guard). Employees were filing leaves for past
  # days to retroactively cover absences. Block at the schema level so
  # both web AND mobile inherit the validation. Admins who need to mark
  # a past day as leave should use the Daily Attendance "mark leave"
  # admin tool, not the self-service Apply Leave form.
  defp validate_not_backdated(changeset) do
    # Only enforce on fresh inserts. Status updates (approve/reject) by
    # admins on existing rows must still pass through this changeset.
    if get_field(changeset, :id) != nil do
      changeset
    else
      start_d = get_field(changeset, :start_date)

      cond do
        not is_struct(start_d, Date) ->
          changeset

        Date.compare(start_d, ist_today()) == :lt ->
          add_error(changeset, :start_date,
            "cannot be in the past. Ask your admin to mark past dates as leave on your behalf."
          )

        true ->
          changeset
      end
    end
  end

  defp ist_today do
    # Droplet runs UTC; "today" in business terms is IST.
    utc = DateTime.utc_now()
    DateTime.add(utc, 5 * 3600 + 30 * 60, :second) |> DateTime.to_date()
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
