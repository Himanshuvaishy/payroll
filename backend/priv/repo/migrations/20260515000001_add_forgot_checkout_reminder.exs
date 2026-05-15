defmodule Payroll.Repo.Migrations.AddForgotCheckoutReminder do
  use Ecto.Migration

  @moduledoc """
  Tracks when we've sent the "you forgot to check out" reminder for a
  given attendance_log row. Lets the cron stay idempotent — once a
  reminder fires for a log, we don't ping the employee again every
  half-hour.
  """

  def change do
    alter table(:attendance_logs) do
      add :forgot_checkout_reminded_at, :utc_datetime, null: true
    end
  end
end
