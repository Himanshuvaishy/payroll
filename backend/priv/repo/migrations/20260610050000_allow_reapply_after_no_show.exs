defmodule Thn.Repo.Migrations.AllowReapplyAfterNoShow do
  @moduledoc """
  Drop the strict (job_id, candidate_user_id) unique index on
  thn_applications so a candidate who no-showed for a trial can
  re-apply to the SAME job. The duplicate-application check moves
  to the controller (do_add_to_job/2 in ImportController) where it
  only blocks re-application when there's already an OPEN
  application for the pair — closed states (no_show_for_trial,
  no_show, rejected, rejected_post_trial, withdrawn) don't block.

  Per Divya 2026-06-10: "Once marked no show trail, the candidate
  can apply again but the admin should know his history." The new
  row coexists with the old closed one; Pipeline + Applicants
  surface a ⚠ Prior no-show chip on the active row.

  Replaced with a plain (non-unique) index for query performance.
  """
  use Ecto.Migration

  def up do
    drop_if_exists(
      index(:thn_applications, [:job_id, :candidate_user_id],
        name: :thn_applications_job_id_candidate_user_id_index
      )
    )

    create_if_not_exists(
      index(:thn_applications, [:job_id, :candidate_user_id],
        name: :thn_applications_job_id_candidate_user_id_index
      )
    )
  end

  def down do
    # Revert to the unique constraint. Will fail if any (job, candidate)
    # pair has multiple rows by the time of rollback — accept that as
    # the natural consequence of the data we accumulated under the
    # relaxed rule.
    drop_if_exists(
      index(:thn_applications, [:job_id, :candidate_user_id],
        name: :thn_applications_job_id_candidate_user_id_index
      )
    )

    create(
      unique_index(:thn_applications, [:job_id, :candidate_user_id],
        name: :thn_applications_job_id_candidate_user_id_index
      )
    )
  end
end
