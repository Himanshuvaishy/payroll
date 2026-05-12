defmodule Payroll.Repo.Migrations.AddAttendanceReview do
  use Ecto.Migration

  def change do
    alter table(:attendance_logs) do
      # "approved" — within window, no review needed (default for existing rows)
      # "pending"  — checked in late, awaiting admin decision
      # "half_day" — admin approved as half day
      # "absent"   — admin marked as absent (check-in voided)
      add :review_status, :string, default: "approved", null: false
      add :late_reason, :string
      add :reviewed_at, :utc_datetime
      add :reviewed_by_user_id, references(:users, on_delete: :nilify_all)
      add :review_note, :string
    end

    create index(:attendance_logs, [:review_status])
  end
end
