defmodule Payroll.Repo.Migrations.AddSnapshotFiredAtToShifts do
  @moduledoc """
  Tracks whether the auto-snapshot has been sent for a given event
  shift's check-in and check-out moments, so the EventSnapshotCron
  doesn't double-fire on subsequent ticks.

  Both columns are NULL until the cron actually fires the snapshot;
  it stamps them with the dispatch time. Only relevant for event
  shifts (event_date IS NOT NULL); recurring shifts ignore these
  columns and continue to be fired by their fixed systemd timers
  (payroll-snapshot-morning-in.timer, etc.).
  """
  use Ecto.Migration

  def change do
    alter table(:shifts) do
      add :snapshot_check_in_fired_at, :utc_datetime
      add :snapshot_check_out_fired_at, :utc_datetime
    end
  end
end
