defmodule Payroll.Repo.Migrations.AddLateAlertSentAtToAttendanceLogs do
  use Ecto.Migration

  @moduledoc """
  Track when the admin was alerted about a still-pending late check-in.

  Set by `Payroll.AttendanceCron.alert_stale_late_check_ins/0` after it
  sends the WhatsApp / in-app notification, so the cron doesn't keep
  re-pinging admins every time it runs. Nullable — null means "no alert
  has been sent yet for this pending row."

  Cleared (set back to nil) when admin acts on the row, but in practice
  we don't bother: once review_status flips away from "pending" the
  cron's query already filters it out, so the timestamp is harmless to
  leave behind as an audit trail of "we did notify Divya before she
  decided".
  """

  def change do
    alter table(:attendance_logs) do
      add :alert_sent_at, :utc_datetime, null: true
    end

    # Used by the cron query: WHERE review_status = 'pending' AND ... AND
    # alert_sent_at IS NULL. Partial index keeps it tiny — only the
    # actively-pending rows are indexed, which is the dozens-not-thousands
    # range we care about.
    create index(
             :attendance_logs,
             [:alert_sent_at],
             where: "review_status = 'pending' AND alert_sent_at IS NULL",
             name: :attendance_logs_pending_alert_idx
           )
  end
end
