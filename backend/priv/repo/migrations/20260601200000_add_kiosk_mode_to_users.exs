defmodule Payroll.Repo.Migrations.AddKioskModeToUsers do
  @moduledoc """
  Mark a user as a "kiosk device" — a phone left at the kitchen
  entrance that any employee uses to mark attendance.

  When this flag is true:
    * On login, the web app routes this user straight to /kiosk-mode
      (the full-screen Team Check-In grid) instead of /dashboard.
    * The /admin/attendance/check-in + /check-out endpoints accept
      this user even though they aren't owner/admin — they're a
      device, not a person.
    * They can mark attendance for ANY employee in their company.

  Owner sets up a kiosk device by:
    1. Creating a user with phone = the device's phone number
       (e.g. +91-7355059591), name = "Kitchen Phone".
    2. Toggling that user's kiosk_mode flag from /admin/devices.
    3. The device's phone receives OTPs normally; on login it lands
       on the dedicated team-checkin screen.

  Cleaner than the earlier kiosk_token + employee_pin design — uses
  the existing OTP login + a single boolean. See
  PayrollWeb.AttendanceController.admin_check_in/2.
  """
  use Ecto.Migration

  def change do
    alter table(:users) do
      add :kiosk_mode, :boolean, null: false, default: false
    end
  end
end
