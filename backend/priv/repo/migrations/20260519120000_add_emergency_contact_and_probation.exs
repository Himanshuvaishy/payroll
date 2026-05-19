defmodule Payroll.Repo.Migrations.AddEmergencyContactAndProbation do
  use Ecto.Migration

  @moduledoc """
  Three missing fields from the Core Features brief's Employee Management
  section that came up in Divya's audit of 2026-05-19:

    1. Emergency contact (name + phone + relation) — useful when someone
       gets hurt on the kitchen floor or doesn't show up for a shift and
       can't be reached. HR-audit standard.
    2. Probation period end date — Salad House gives most kitchen staff
       a 90-day probation. Admin needs to see "67 days left" at a glance
       so they can schedule a confirmation review before the date passes.

  All fields nullable so existing employees aren't forced to backfill
  immediately; profile UI prompts admin to fill them when convenient.
  """

  def change do
    alter table(:employees) do
      add :emergency_contact_name, :string
      add :emergency_contact_phone, :string
      add :emergency_contact_relation, :string
      add :probation_end_date, :date
    end
  end
end
