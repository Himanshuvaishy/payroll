defmodule Payroll.Repo.Migrations.AddToolAccessToEmployees do
  use Ecto.Migration

  # Per-employee access flags for the off-payroll tools the kitchen
  # team also uses (Amigo PayRoll itself + Task Manager + Recipe
  # Calculator are the three today). Shape:
  #   %{"amigo_payroll" => true, "task_manager" => false,
  #     "recipe_calculator" => true}
  # Empty %{} means "no explicit toggle yet" — frontend treats every
  # tool as OFF until admin turns it on. Surfaced on
  # /admin/employees/[id] under a "Tool access" section for kitchen
  # employees whose designation isn't "Kitchen Support".
  def change do
    alter table(:employees) do
      add :tool_access, :map, default: %{}
    end
  end
end
