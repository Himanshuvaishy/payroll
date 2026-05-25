defmodule Payroll.Repo.Migrations.AddDeviceTokensAndShiftReminders do
  use Ecto.Migration

  def change do
    # FCM tokens registered by the mobile app. One row per
    # device-per-user. A single user can have multiple devices
    # (e.g. their phone + their spouse's phone if they share an
    # account, though we discourage that). The token itself is
    # globally unique per app install so the upsert key is the
    # token, not (user_id, token).
    #
    # `last_seen_at` is bumped on every register call so we can
    # garbage-collect tokens that haven't pinged in a month
    # (uninstall, factory reset, etc.) and stop wasting FCM
    # quota on dead endpoints.
    create table(:device_tokens) do
      add :user_id, references(:users, on_delete: :delete_all), null: false
      add :fcm_token, :text, null: false
      add :platform, :string, null: false, default: "android"
      add :app_version, :string
      add :last_seen_at, :utc_datetime, null: false

      timestamps(type: :utc_datetime)
    end

    create unique_index(:device_tokens, [:fcm_token])
    create index(:device_tokens, [:user_id])
    create index(:device_tokens, [:last_seen_at])

    # Idempotency log for shift-start reminders. One row per
    # (employee, work_date, kind) — `kind` is either "push" or
    # "sms_fallback" so we record both delivery attempts in a
    # single table. Existence of a row means "we tried to send
    # this reminder"; the `delivered_at` stamp says when.
    #
    # The cron checks this table at the top of each tick: if a
    # push row already exists for today, skip. Cheap dedupe across
    # cron restarts, drift, etc.
    create table(:shift_reminders) do
      add :employee_id, references(:employees, on_delete: :delete_all), null: false
      add :work_date, :date, null: false
      add :kind, :string, null: false
      add :shift, :string
      add :delivered_at, :utc_datetime
      add :error, :string

      timestamps(type: :utc_datetime)
    end

    create unique_index(:shift_reminders, [:employee_id, :work_date, :kind])
    create index(:shift_reminders, [:work_date])
  end
end
