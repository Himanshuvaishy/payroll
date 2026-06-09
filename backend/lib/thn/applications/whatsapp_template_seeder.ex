defmodule Thn.Applications.WhatsAppTemplateSeeder do
  @moduledoc """
  Seeds the 13 ATS pipeline WhatsApp templates into a company's HR
  Templates section with the right `ats_<stage>` codes so HR (Om)
  doesn't have to remember the exact code conventions when creating
  templates from scratch. Defaults match the English bodies in
  `frontend/src/lib/ats-whatsapp-templates.ts`.

  Idempotent — if a template with a given code already exists for the
  company, it's left untouched (don't clobber HR edits on re-seed).
  Re-run safely whenever a new company onboards, or after adding a new
  stage to the pipeline.

  Usage (via RPC on droplet):

      Thn.Applications.WhatsAppTemplateSeeder.seed_for_company!(company_id)

  Or to seed every existing company at once:

      Thn.Applications.WhatsAppTemplateSeeder.seed_all!()

  Manager (Divya) 2026-06-09 — wanted HR-managed templates instead of
  hardcoded ones, but Om shouldn't have to memorize `ats_<stage>`
  codes. Pre-creating the rows in his templates list makes the
  workflow "edit bodies" instead of "create from scratch with exact
  codes".
  """

  import Ecto.Query
  alias Payroll.{Repo, HR.Template}

  # (code, title, body) — code is the load-bearing identifier the
  # ATS Pipeline reads. Title is the human-readable label HR sees in
  # /admin/templates. Body is the default WhatsApp message; HR can
  # edit it freely as long as the merge placeholders stay correct.
  @templates [
    {"ats_applied", "ATS — Applied (WhatsApp)",
     "Hello {{candidate.name}}, thank you for applying for the {{job.title}} role at The Salad House. We have received your application and will review your profile carefully. We'll be in touch with the next steps shortly."},
    {"ats_shortlisted", "ATS — Shortlisted (WhatsApp)",
     "Hello {{candidate.name}}, great news — you have been shortlisted for the {{job.title}} role at The Salad House. We'd like to invite you for a trial day at our kitchen. Could you share your availability this week?"},
    {"ats_trial_scheduled", "ATS — Trial Scheduled (WhatsApp)",
     "Hello {{candidate.name}}, your trial for the {{job.title}} role at The Salad House is scheduled. Please arrive by [TIME] at [LOCATION]. Wear comfortable kitchen-appropriate clothes and closed shoes — you'll be on the kitchen floor with the team. Please reply to confirm."},
    {"ats_no_show_for_trial", "ATS — No Show for Trial (WhatsApp)",
     "Hello {{candidate.name}}, we noticed you couldn't make it to your trial today. We hope everything is okay. Please let us know if you would like to reschedule for another day this week."},
    {"ats_rejected_post_trial", "ATS — Rejected Post Trial (WhatsApp)",
     "Hello {{candidate.name}}, thank you for taking the time to attend the trial at The Salad House. After careful consideration, we have decided to move forward with other candidates for this role. We genuinely appreciate your effort and wish you the very best for your career ahead."},
    {"ats_offered", "ATS — Offered (WhatsApp)",
     "Hello {{candidate.name}}, we are pleased to offer you the {{job.title}} role at The Salad House. The compensation is ₹[AMOUNT] per month and we would like you to start on [DATE]. Please confirm whether you would like to accept the offer."},
    {"ats_accepted", "ATS — Accepted (WhatsApp)",
     "Hello {{candidate.name}}, wonderful — we are excited to have you joining The Salad House team. We will share the final joining details and documents required shortly. Welcome aboard!"},
    {"ats_hired", "ATS — Hired (WhatsApp)",
     "Hello {{candidate.name}}, welcome to The Salad House. Your first day will be [DATE]. Please reach the kitchen by [TIME]. Kindly bring [DOCUMENTS] for onboarding. Looking forward to having you on the team."},
    {"ats_joined", "ATS — Joined (WhatsApp)",
     "Hello {{candidate.name}}, hope your first few days at The Salad House are going well. Please reach out if you need anything or have any questions — we're here to help."},
    {"ats_on_hold", "ATS — Onhold (WhatsApp)",
     "Hello {{candidate.name}}, your application for the {{job.title}} role at The Salad House is currently on hold while we evaluate other candidates. We will get back to you with an update in the next few days. Thank you for your patience."},
    {"ats_rejected", "ATS — Rejected (WhatsApp)",
     "Hello {{candidate.name}}, thank you for your interest in the {{job.title}} role at The Salad House. After review, we have decided not to move forward with your application at this time. We appreciate the effort you put in and wish you the best in your job search."},
    {"ats_no_show", "ATS — No Show (WhatsApp)",
     "Hello {{candidate.name}}, we noticed you did not check in today. We hope everything is okay — please let us know the reason and whether we should expect you tomorrow."},
    {"ats_withdrawn", "ATS — Withdrawn (WhatsApp)",
     "Hello {{candidate.name}}, thank you for your time and interest in The Salad House. The application has been closed for now. Please feel free to reach out if you ever want to revisit the {{job.title}} role with us."}
  ]

  @doc """
  Seed all 13 templates for one company. Returns a summary
  `%{created: n, skipped: m}` map so the caller can log what
  changed. `skipped` counts rows that already existed (idempotency).
  """
  def seed_for_company!(company_id) when is_integer(company_id) do
    Enum.reduce(@templates, %{created: 0, skipped: 0}, fn {code, title, body},
                                                          acc ->
      existing =
        from(t in Template,
          where: t.company_id == ^company_id and t.code == ^code,
          select: t.id
        )
        |> Repo.one()

      if existing do
        Map.update!(acc, :skipped, &(&1 + 1))
      else
        %Template{}
        |> Template.changeset(%{
          "company_id" => company_id,
          "code" => code,
          "title" => title,
          # ATS pipeline templates live in their own "ats" team so
          # they don't pollute the Kitchen Team list with 13 extra
          # rows. The team filter UI in /admin/templates picks up
          # any team value HR uses, so "ats" appears as its own tab
          # alongside Kitchen Team and Tech. Himanshu 2026-06-09 —
          # "create ats template here instead of merging into kitchen".
          "category" => "candidate",
          "team" => "ats",
          "channel" => "whatsapp",
          "body" => body,
          "active" => true
        })
        |> Repo.insert!()

        Map.update!(acc, :created, &(&1 + 1))
      end
    end)
  end

  @doc """
  Seed for every company in the system. Use sparingly — typically
  only run once during the initial rollout. Returns
  `%{company_id => %{created: n, skipped: m}}`.
  """
  def seed_all! do
    Payroll.Accounts.Company
    |> Repo.all()
    |> Enum.into(%{}, fn co -> {co.id, seed_for_company!(co.id)} end)
  end
end
