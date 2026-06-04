defmodule Payroll.Repo.Migrations.AddSortOrderToHrTemplates do
  use Ecto.Migration

  @moduledoc """
  Per-company manual ordering of HR templates. Backs the drag-and-
  drop reorder on /admin/templates. Existing rows get a deterministic
  initial order (id, ascending) so the first render after deploy
  matches what admins saw before; from there they can drag to
  whatever order they want.

  Defaults new rows to 1_000_000 so freshly created templates sort
  to the bottom (and the admin can pull them up to wherever they
  want) without us having to compute "max + 1" on every insert.

  Added 2026-06-04 per Himanshu's request alongside the in-app
  PDF/image viewer for template attachments.
  """

  def change do
    alter table(:hr_templates) do
      add :sort_order, :integer, default: 1_000_000, null: false
    end

    # Seed existing rows so drag-drop starts from a stable order
    # (smallest id first). Idempotent because UPDATE ... SET = id
    # is a no-op on a re-run.
    execute(
      "UPDATE hr_templates SET sort_order = id WHERE sort_order = 1000000",
      "" # no-op down — column is dropped anyway
    )

    create index(:hr_templates, [:company_id, :sort_order])
  end
end
