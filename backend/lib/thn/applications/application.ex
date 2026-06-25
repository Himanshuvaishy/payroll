defmodule Thn.Applications.Application do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Jobs.Job
  alias Thn.Applications.ApplicationAnswer

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  # 2026-06-09 — manager-requested pipeline rename + new buckets for
  # the kitchen-specific hiring workflow:
  #   trial_scheduled         (was: interview — kitchen "interviews" are
  #                            literal cooking trial sessions)
  #   no_show_for_trial       (new — candidate didn't turn up)
  #   rejected_post_trial     (new — failed during the trial)
  #   on_hold                 (new — paused for review/budget)
  # `interview` and `no_show` kept for backward-compat with existing
  # rows; the UI surfaces the new labels but the DB still accepts
  # the legacy values so validate_inclusion passes on old data.
  # `withdrawn` stays as the soft-delete state.
  # `contacted` (2026-06-18) — HR reached out (call / WhatsApp) but the
  # candidate isn't shortlisted yet; sits between applied and shortlisted.
  @statuses ~w(
    applied contacted shortlisted trial_scheduled offered accepted hired joined
    rejected no_show_for_trial rejected_post_trial on_hold
    withdrawn interview no_show
  )

  schema "thn_applications" do
    field :status, :string, default: "applied"
    field :cover_letter, :string
    field :resume_url_snapshot, :string
    field :status_updated_at, :utc_datetime
    field :seen_at, :utc_datetime
    field :notes, :string
    # Phase 4 Hire→Onboard handoff columns. Stamped by
    # Payroll.AtsBridge.onboard/2 the moment a candidate becomes a
    # payroll employee.
    field :payroll_employee_id, :integer
    field :payroll_employee_code, :string
    field :joined_at, :utc_datetime
    belongs_to :job, Job
    belongs_to :candidate, User, foreign_key: :candidate_user_id
    belongs_to :status_updated_by, User, foreign_key: :status_updated_by_id
    has_many :answers, ApplicationAnswer
    timestamps(type: :utc_datetime)
  end

  def changeset(app, attrs) do
    app
    |> cast(attrs, [
      :status,
      :cover_letter,
      :resume_url_snapshot,
      :status_updated_at,
      :seen_at,
      :notes,
      :job_id,
      :candidate_user_id,
      :status_updated_by_id,
      :payroll_employee_id,
      :payroll_employee_code,
      :joined_at
    ])
    |> validate_required([:job_id, :candidate_user_id])
    |> validate_inclusion(:status, @statuses)
    # Notes is a free-form text blob. 10 000 chars (~2 pages) is plenty for
    # interview feedback / reference notes / etc. and stops a careless or
    # malicious caller from bloating the row with megabytes.
    |> validate_length(:notes, max: 10_000)

    # NOTE: (job_id, candidate_user_id) unique constraint was DROPPED
    # in migration 20260610050000_allow_reapply_after_no_show. A
    # candidate can have multiple applications to the same job now,
    # provided no MORE than one is in an "open" stage at any time.
    # The duplicate check moved to the controller (do_add_to_job/2)
    # — see ImportController + has_open_application?/2.
    # Divya 2026-06-10: "Once marked no show trail, the candidate
    # can apply again."
  end

  def statuses, do: @statuses
end
