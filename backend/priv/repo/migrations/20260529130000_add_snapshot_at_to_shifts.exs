defmodule Payroll.Repo.Migrations.AddSnapshotAtToShifts do
  @moduledoc """
  Lets the owner pick the EXACT IST clock time at which an event
  shift's check-in / check-out auto-snapshot should fire, instead of
  the hard-coded "start + 1h / end + 1h" default. Stored as HH:MM
  strings (matching `start_time`'s format) so the time-picker UI on
  the Teams page can write them directly.

  NULL = fall back to start_time + 1h / end_time + 1h. Owner can leave
  the picker blank if they're happy with the default cadence.
  """
  use Ecto.Migration

  def change do
    alter table(:shifts) do
      add :check_in_snapshot_at, :string, size: 5
      add :check_out_snapshot_at, :string, size: 5
    end
  end
end
