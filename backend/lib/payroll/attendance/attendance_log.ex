defmodule Payroll.Attendance.AttendanceLog do
  use Ecto.Schema
  import Ecto.Changeset

  schema "attendance_logs" do
    field :check_in_at, :utc_datetime
    field :check_out_at, :utc_datetime
    field :work_date, :date
    field :note, :string

    field :check_in_selfie_path, :string
    field :check_in_latitude, :float
    field :check_in_longitude, :float
    field :check_in_location_accuracy, :float

    field :check_out_selfie_path, :string
    field :check_out_latitude, :float
    field :check_out_longitude, :float
    field :check_out_location_accuracy, :float

    # Review flow for late check-ins (outside the company shift window).
    # "approved" → within window OR admin-approved (counts as full day)
    # "pending"  → outside window with reason, admin not yet decided
    # "half_day" → admin marked as half day
    # "absent"   → admin marked as absent (check-in voided in payroll)
    field :review_status, :string, default: "approved"
    field :late_reason, :string
    field :reviewed_at, :utc_datetime
    field :review_note, :string

    # When we sent the "you forgot to check out" SMS / in-app reminder
    # for this log. Set by Payroll.CheckOutReminder so the cron doesn't
    # spam the employee every 30 minutes once they've been pinged.
    field :forgot_checkout_reminded_at, :utc_datetime

    # When we sent the "X is still pending your review" alert to admins
    # for this late check-in. Set by
    # Payroll.AttendanceCron.alert_stale_late_check_ins/0 once it pings
    # WhatsApp + in-app. Prevents the cron from re-alerting every 30
    # min while the row is still pending; admin gets exactly one nudge
    # 5h after the late check-in.
    field :alert_sent_at, :utc_datetime

    # Cutoff (HH:MM) that was in effect when the check-in landed. Frozen
    # here so future edits to the shifts table can't retroactively flip
    # this row from "late" to "on time" (or vice versa). See migration
    # 20260529100000_add_late_after_at_check_in_to_attendance_logs.
    # Nullable so older rows pre-migration / pre-backfill keep working
    # via the fallback in Dashboard.late?/2.
    field :late_after_at_check_in, :string

    # Mandatory reason collected when the employee tries to check OUT
    # before completing the 8-hour minimum work day. Without one the
    # check-out is rejected with {:error, :early_checkout_reason_required}
    # and the client must re-submit with `early_checkout_reason`.
    # Surfaced verbatim on the attendance history row + the admin SMS
    # so the owner can spot patterns of short days. early_checkout_hours
    # freezes how long they'd worked at the moment of check-out
    # (minute precision) so we can show "left after 6.5h" in admin views.
    field :early_checkout_reason, :string
    field :early_checkout_hours, :decimal

    # Admin-supplied reason when an owner/admin force-closes an
    # attendance row because the employee forgot to tap out themselves.
    # Distinct from early_checkout_reason (employee-supplied for
    # sub-8h self-checkouts). Repro: Divya 2026-06-08 — Ravi finished
    # his kitchen shift and forgot to mark on the shared kiosk.
    field :emergency_checkout_reason, :string

    # Owner/admin marker: this work_date was a DOUBLE SHIFT (employee
    # worked two shifts). Display-only record -- does NOT change worked-
    # day counts or pay. Set via the attendance-preview per-day toggle
    # (PATCH /admin/attendance/logs/:id). Per Himanshu 2026-06-26.
    field :double_shift, :boolean, default: false

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :reviewed_by, Payroll.Accounts.User, foreign_key: :reviewed_by_user_id

    timestamps(type: :utc_datetime)
  end

  @check_in_fields [
    :employee_id,
    :check_in_at,
    :work_date,
    :note,
    :check_in_selfie_path,
    :check_in_latitude,
    :check_in_longitude,
    :check_in_location_accuracy,
    :review_status,
    :late_reason,
    :late_after_at_check_in
  ]

  @check_out_fields [
    :check_out_at,
    :note,
    :check_out_selfie_path,
    :check_out_latitude,
    :check_out_longitude,
    :check_out_location_accuracy,
    :early_checkout_reason,
    :early_checkout_hours,
    :emergency_checkout_reason
  ]

  def check_in_changeset(log, attrs) do
    log
    |> cast(attrs, @check_in_fields)
    |> validate_required([:employee_id, :check_in_at, :work_date])
    |> validate_required([
      :check_in_selfie_path,
      :check_in_latitude,
      :check_in_longitude
    ], message: "is required — enable camera and location to check in")
  end

  def check_out_changeset(log, attrs) do
    log
    |> cast(attrs, @check_out_fields)
    |> validate_required([:check_out_at])
    |> validate_required([
      :check_out_selfie_path,
      :check_out_latitude,
      :check_out_longitude
    ], message: "is required — enable camera and location to check out")
  end
end
