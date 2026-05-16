defmodule Payroll.Repo.Migrations.AddNotificationDismissedAtToUsers do
  use Ecto.Migration

  def change do
    # Per-user "I've already seen the pending queue for surface X" stamps.
    # Sidebar approval badges suppress items whose inserted_at is older
    # than this timestamp for the surface, so the red dot clears the
    # moment an admin visits the page even if the underlying items are
    # still pending. New items arriving later re-trigger the badge.
    #
    # Stored as a jsonb map: %{"reimbursements" => "2026-05-16T...",
    # "attendance" => "...", "leaves" => "..."}.
    alter table(:users) do
      add :notification_dismissed_at, :map, default: %{}, null: false
    end
  end
end
