defmodule ThnWeb.Employer.WhatsAppTemplatesController do
  @moduledoc """
  Returns HR-customized WhatsApp templates keyed by ATS pipeline
  stage. The Pipeline page on the frontend calls this once on mount,
  caches the result, and uses it (when present) instead of the
  hardcoded English defaults baked into the bundle.

  Manager (Divya) 2026-06-09 — "we can use HR template which is
  present in payroll so which is present take from payroll for
  stage status otherwise what you choose keep it". HR already
  maintains payroll-side templates via /admin/templates; this
  endpoint lets the ATS reuse that surface for stage-aware candidate
  messaging.

  Convention: HR creates templates with codes `ats_<stage>` —
  e.g. `ats_applied`, `ats_trial_scheduled`, `ats_no_show_for_trial`.
  Only active templates are returned. Channel "whatsapp" and "any"
  qualify; "sms" / "email" specific templates are filtered out.

  Merge placeholders in the body should follow the same `{{path.to.field}}`
  convention as payroll templates. Suggested set for ATS context:
    * `{{candidate.name}}`   — candidate's full name
    * `{{candidate.phone}}`  — candidate's phone (rarely useful, but available)
    * `{{job.title}}`        — job title they applied for
    * `{{company.name}}`     — employer's company name

  Body interpolation happens client-side (the Pipeline page already
  has the candidate's full record in memory and avoids a round-trip
  per WhatsApp click).
  """
  use Phoenix.Controller, formats: [:json]
  import Ecto.Query

  alias Payroll.{Repo, Scope}

  # Stages we expose. Matches Thn.Applications.Application @statuses
  # plus legacy aliases. If HR creates an `ats_<stage>` template for
  # any of these codes, it overrides the default. Adding a new
  # stage means adding a row here AND adding the matching default
  # to the frontend lib/ats-whatsapp-templates.
  @stages [
    "applied",
    "shortlisted",
    "trial_scheduled",
    "interview",
    "no_show_for_trial",
    "rejected_post_trial",
    "offered",
    "accepted",
    "hired",
    "joined",
    "on_hold",
    "rejected",
    "no_show",
    "withdrawn"
  ]

  def index(%{assigns: %{current_scope: scope}} = conn, _params) do
    do_index(conn, scope)
  end

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    do_index(conn, scope)
  end

  defp do_index(conn, scope) do
    company_id = Scope.company_id(scope)

    codes = Enum.map(@stages, &("ats_" <> &1))

    # Pull all matching templates in one query so we don't N+1 over
    # the 13 stages. Filter to active + whatsapp/any channel.
    templates =
      from(t in Payroll.HR.Template,
        where:
          t.company_id == ^company_id and
            t.code in ^codes and
            t.active == true and
            t.channel in ["whatsapp", "any"],
        select: %{code: t.code, body: t.body}
      )
      |> Repo.all()

    # Reduce into a {stage => body} map. The "ats_" prefix gets
    # stripped so the frontend keys read like the stage enum
    # ("trial_scheduled" not "ats_trial_scheduled").
    by_stage =
      Enum.into(templates, %{}, fn %{code: code, body: body} ->
        stage = String.replace_prefix(code, "ats_", "")
        {stage, body}
      end)

    json(conn, %{data: by_stage})
  end
end
