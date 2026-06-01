defmodule Payroll.Repo.Migrations.AddKioskModeTables do
  @moduledoc """
  Kiosk Mode — lets a whole team mark attendance from ONE shared phone
  without each employee logging in/out.

  Two tables:

    1. `employee_pins` — per-employee 4-digit PIN (hashed). Owner sets
       the PIN once from /admin/employees/[id]. Employee enters it on
       the kiosk after tapping their name. Failed-attempt tracking +
       lockout window deter brute-force.

    2. `kiosk_tokens` — opaque per-device token the kiosk app stores.
       Owner generates one per kiosk (e.g. "Kitchen entrance",
       "Office entrance") from /admin/kiosk. Token is the kiosk's
       "Bearer" — POST /kiosk/check-in carries it in Authorization.
       Revokable from admin UI.

  Designed so EVERY downstream system (late stamp, auto-shift, auto-
  checkout, snapshot SMS, dashboard, admin grid) keeps working as-is —
  the kiosk endpoint just calls Attendance.check_in/2 after verifying
  PIN + kiosk token. The existing cascade does the rest.
  """
  use Ecto.Migration

  def change do
    create table(:employee_pins) do
      add :employee_id, references(:employees, on_delete: :delete_all), null: false
      add :hashed_pin, :string, null: false
      add :failed_attempts, :integer, null: false, default: 0
      add :locked_until, :utc_datetime

      timestamps(type: :utc_datetime)
    end

    # One PIN per employee. Owner can reset (which updates the row),
    # not append. Unique index keeps the data shape simple and lets
    # the API use upsert semantics.
    create unique_index(:employee_pins, [:employee_id])

    create table(:kiosk_tokens) do
      add :company_id, references(:companies, on_delete: :delete_all), null: false
      add :token, :string, null: false
      add :label, :string, null: false
      add :last_used_at, :utc_datetime
      add :active, :boolean, null: false, default: true

      timestamps(type: :utc_datetime)
    end

    # Token must be globally unique — it's the kiosk's bearer.
    create unique_index(:kiosk_tokens, [:token])
    # Indexed by company for the admin "list my kiosks" query.
    create index(:kiosk_tokens, [:company_id])
  end
end
