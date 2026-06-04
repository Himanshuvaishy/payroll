defmodule Payroll.Repo.Migrations.AddTeamToHrTemplates do
  use Ecto.Migration

  @moduledoc """
  Two-level template hierarchy: Team → Sub-category. Until now an
  HR template just had a flat `category` field (joining / trial /
  exit / outreach / candidate / verification / other / custom). The
  recent reorg repurposed `category` to hold a top-level team value
  ("kitchen_team" / "tech") which collapsed the original semantic
  buckets.

  This migration restores the hierarchy properly:

    * New column `team` (text, default "kitchen_team") = top-level
      bucket — Kitchen Team, Tech, or any custom team admin creates.
    * Existing `category` column = sub-category WITHIN that team
      (joining / trial / exit / etc.).

  Backfill plan (one-shot inside this migration so the data lands
  back in a sensible shape):

    1. team = current category (which is "kitchen_team" / "tech"
       after the recent reorg).
    2. category = guessed back from the template's `code` prefix
       (cold_outreach* → outreach, trial* → trial, etc.).

  After this runs:
    Kitchen Team
      ├─ Joining (2)
      ├─ Trial (1)
      ├─ Verification (1)
      ├─ Cold Outreach (1)
      ├─ Exit / Relieving (2)
      └─ Other (1)
    Tech
      ├─ Candidate (1)
      └─ Cold Outreach (1)

  Added 2026-06-04 per Himanshu's two-level CRUD request.
  """

  def change do
    alter table(:hr_templates) do
      add :team, :string, default: "kitchen_team", null: false
    end

    create index(:hr_templates, [:company_id, :team, :category])

    flush()

    # 1) Promote the existing (kitchen_team / tech) category value
    #    up to the new team column. Idempotent — re-running on a
    #    DB where team is already set leaves it alone.
    execute(
      """
      UPDATE hr_templates
      SET team = category
      WHERE category IN ('kitchen_team', 'tech')
        AND (team IS NULL OR team = 'kitchen_team');
      """,
      ""
    )

    # 2) Restore the semantic sub-category from the template code
    #    prefix. We only touch rows whose category is still one of
    #    the old top-level slugs, so re-running is a no-op.
    execute(
      """
      UPDATE hr_templates
      SET category = CASE
        WHEN code LIKE 'cold_outreach%' THEN 'outreach'
        WHEN code LIKE 'trial%' THEN 'trial'
        WHEN code LIKE 'verification%' THEN 'verification'
        WHEN code LIKE 'onboarding%' OR code LIKE 'joining%' THEN 'joining'
        WHEN code LIKE 'medical%' THEN 'other'
        WHEN code LIKE 'relieving%' OR code LIKE 'resignation%' THEN 'exit'
        WHEN code LIKE 'candidate%' THEN 'candidate'
        ELSE 'other'
      END
      WHERE category IN ('kitchen_team', 'tech');
      """,
      ""
    )
  end
end
