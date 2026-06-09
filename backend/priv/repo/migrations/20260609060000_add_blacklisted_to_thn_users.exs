defmodule Payroll.Repo.Migrations.AddBlacklistedToThnUsers do
  use Ecto.Migration

  # Auto-blacklist candidates who no-show for their kitchen trial
  # (status="no_show_for_trial"). When the flag is true, the public
  # job-board application endpoint rejects future submissions from
  # this user's phone. blacklist_reason captures the application
  # event ("no-show for trial · 2026-06-09 · Commis Chef") so admins
  # can see why the candidate is blocked when reviewing later.
  # Manager spec — Om / Divya 2026-06-09.
  def change do
    alter table(:thn_users) do
      add :blacklisted, :boolean, null: false, default: false
      add :blacklist_reason, :text
    end
  end
end
