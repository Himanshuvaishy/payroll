defmodule Payroll.Repo.Migrations.CreateThnPayrollLinks do
  @moduledoc """
  Bridge table linking a payroll user (integer PK) with a THN user (UUID PK).

  One-to-one in both directions — a payroll employee maps to at most one
  ATS candidate identity, and vice versa. This is how a hired candidate's
  ATS history follows them onto the payroll dashboard.
  """
  use Ecto.Migration

  def change do
    create table(:thn_payroll_links) do
      add :payroll_user_id, references(:users, on_delete: :delete_all), null: false
      add :thn_user_id,
          references(:thn_users, on_delete: :delete_all, type: :binary_id),
          null: false
      add :linked_at, :utc_datetime, null: false
      timestamps(type: :utc_datetime)
    end

    create unique_index(:thn_payroll_links, [:payroll_user_id])
    create unique_index(:thn_payroll_links, [:thn_user_id])
  end
end
