defmodule Thn.Companies do
  @moduledoc "Companies (employers) + employer membership + team RBAC + WhatsApp templates."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Accounts
  alias Thn.Companies.{Company, EmployerProfile, CompanyMember, WaTemplate}

  # ── Companies ───────────────────────────────────────────
  def list_companies(opts \\ []) do
    Company
    |> maybe_active(opts)
    |> preload(:city)
    |> order_by([c], desc: c.inserted_at)
    |> Repo.all()
  end

  def get_company(id), do: Repo.get(Company, id) |> Repo.preload(:city)
  def get_company_by_slug(slug), do: Repo.get_by(Company, slug: slug) |> Repo.preload(:city)

  @doc """
  Public lookup — returns a company only if status is "active" (and, if the
  approval flow is on, approval_status is "approved"). Suspended, rejected,
  and soft-deleted companies are invisible to unauthenticated callers.
  """
  def get_public_company_by_slug(slug) do
    from(c in Company,
      where: c.slug == ^slug and c.status == "active"
              and (is_nil(c.approval_status) or c.approval_status == "approved"),
      preload: [:city]
    )
    |> Repo.one()
  end

  def create_company(attrs), do: %Company{} |> Company.changeset(attrs) |> Repo.insert()

  def update_company(%Company{} = c, attrs), do: c |> Company.changeset(attrs) |> Repo.update()
  def delete_company(%Company{} = c), do: Repo.delete(c)

  def verify_company(%Company{} = c), do: update_company(c, %{verified: true})

  def suspend_company(%Company{} = c), do: update_company(c, %{status: "suspended"})
  def activate_company(%Company{} = c), do: update_company(c, %{status: "active"})
  def soft_delete_company(%Company{} = c), do: update_company(c, %{status: "deleted"})

  # ── Employer membership (legacy single-row pivot) ────────
  def get_employer_profile_for_user(user_id) do
    EmployerProfile
    |> where([e], e.user_id == ^user_id)
    |> preload(company: :city)
    |> Repo.one()
  end

  def create_employer_with_company(user_id, company_attrs, profile_attrs \\ %{}) do
    Repo.transaction(fn ->
      with {:ok, company} <- create_company(company_attrs),
           {:ok, profile} <-
             %EmployerProfile{}
             |> EmployerProfile.changeset(
               Map.merge(profile_attrs, %{
                 "user_id" => user_id,
                 "company_id" => company.id,
                 "is_primary" => true
               })
             )
             |> Repo.insert(),
           {:ok, _member} <- ensure_member(company.id, user_id, "owner"),
           {:ok, _templates} <- seed_default_wa_templates(company.id) do
        %{company: company, profile: profile}
      else
        {:error, cs} -> Repo.rollback(cs)
      end
    end)
  end

  def update_employer_profile(%EmployerProfile{} = p, attrs) do
    p |> EmployerProfile.changeset(attrs) |> Repo.update()
  end

  # ── Company members (team RBAC) ──────────────────────────
  def list_members(company_id) do
    CompanyMember
    |> where([m], m.company_id == ^company_id)
    |> preload(:user)
    |> order_by([m], asc: m.inserted_at)
    |> Repo.all()
  end

  def get_member(company_id, user_id) do
    Repo.get_by(CompanyMember, company_id: company_id, user_id: user_id)
  end

  def get_member!(id), do: Repo.get!(CompanyMember, id) |> Repo.preload(:user)

  def ensure_member(company_id, user_id, role \\ "admin") do
    case get_member(company_id, user_id) do
      nil ->
        %CompanyMember{}
        |> CompanyMember.changeset(%{
          "company_id" => company_id,
          "user_id" => user_id,
          "membership_role" => role
        })
        |> Repo.insert()

      member ->
        {:ok, member}
    end
  end

  def invite_member(company_id, phone, role \\ "admin") do
    phone = Accounts.normalize_phone(phone)

    Repo.transaction(fn ->
      user =
        case Accounts.find_user_by_phone(phone) do
          nil ->
            case Accounts.create_user(%{phone: phone, roles: ["employer"], active_role: "employer"}) do
              {:ok, u} -> u
              {:error, cs} -> Repo.rollback(cs)
            end

          existing ->
            case Accounts.ensure_role_and_activate(existing, existing.active_role || "employer") do
              {:ok, u} ->
                # Make sure employer role is in their list (don't force active)
                roles = if "employer" in u.roles, do: u.roles, else: u.roles ++ ["employer"]
                {:ok, u} = Accounts.update_user(u, %{roles: roles, active_role: u.active_role || "employer"})
                u

              {:error, cs} ->
                Repo.rollback(cs)
            end
        end

      case ensure_member(company_id, user.id, role) do
        {:ok, member} -> Repo.preload(member, :user)
        {:error, cs} -> Repo.rollback(cs)
      end
    end)
  end

  def update_member_role(%CompanyMember{} = m, role) do
    m |> CompanyMember.changeset(%{"membership_role" => role}) |> Repo.update()
  end

  def remove_member(%CompanyMember{} = m), do: Repo.delete(m)

  @doc """
  All company memberships for a given user (across companies). Used when a
  user is part of multiple companies (rare but supported).
  """
  def memberships_for_user(user_id) do
    CompanyMember
    |> where([m], m.user_id == ^user_id)
    |> preload(company: :city)
    |> Repo.all()
  end

  @doc "Get the primary company + membership role for this employer user."
  def primary_company_membership(user_id) do
    case get_employer_profile_for_user(user_id) do
      nil ->
        nil

      %EmployerProfile{company: company} = profile when not is_nil(company) ->
        role =
          case get_member(company.id, user_id) do
            nil -> "owner"
            m -> m.membership_role
          end

        %{company: company, profile: profile, membership_role: role}

      _ ->
        nil
    end
  end

  @permissions %{
    "owner" => MapSet.new([
      :edit_profile,
      :manage_team,
      :manage_jobs,
      :view_applicants,
      :manage_pipeline,
      :wa_candidates,
      :manage_templates
    ]),
    "admin" => MapSet.new([
      :edit_profile,
      :manage_jobs,
      :view_applicants,
      :manage_pipeline,
      :wa_candidates,
      :manage_templates
    ]),
    "viewer" => MapSet.new([
      :view_applicants,
      :wa_candidates
    ])
  }

  def permissions_for(role) when is_binary(role) do
    Map.get(@permissions, role, MapSet.new())
    |> MapSet.to_list()
    |> Enum.map(&Atom.to_string/1)
  end

  def can?(role, permission) when is_binary(role) and is_atom(permission) do
    @permissions
    |> Map.get(role, MapSet.new())
    |> MapSet.member?(permission)
  end

  # ── WhatsApp templates ───────────────────────────────────
  # The 13 ATS pipeline-stage WhatsApp templates. Moved here from the
  # payroll HR Templates section (hr_templates team="ats") on 2026-06-18
  # per Himanshu — ATS templates belong in the ATS WhatsApp Templates
  # page, not payroll admin. Bodies mirror
  # frontend/src/lib/ats-whatsapp-templates.ts (the Pipeline's send
  # source). {{candidate.name}} / {{job.title}} are filled from the
  # candidate; [SQUARE] gaps are intentional — HR fills time / salary /
  # date before sending. Keys are the pipeline stage codes so a future
  # wiring of the Pipeline send to this store maps 1:1.
  @default_templates [
    %{
      "key" => "applied",
      "title" => "Applied",
      "body" =>
        "Hello {{candidate.name}}, thank you for applying for the {{job.title}} role at The Salad House. We have received your application and will review your profile carefully. We'll be in touch with the next steps shortly."
    },
    %{
      "key" => "contacted",
      "title" => "Contacted",
      "body" =>
        "Hello {{candidate.name}}, this is regarding your application for the {{job.title}} role at The Salad House. We'd like to connect for a quick chat — could you share a convenient time to talk?"
    },
    %{
      "key" => "shortlisted",
      "title" => "Shortlisted",
      "body" =>
        "Hello {{candidate.name}}, great news — you have been shortlisted for the {{job.title}} role at The Salad House. We'd like to invite you for a trial day at our kitchen. Could you share your availability this week?"
    },
    %{
      "key" => "trial_scheduled",
      "title" => "Trial Scheduled",
      "body" =>
        "Hello {{candidate.name}}, your trial for the {{job.title}} role at The Salad House is scheduled. Please arrive by [TIME] at [LOCATION]. Wear comfortable kitchen-appropriate clothes and closed shoes — you'll be on the kitchen floor with the team. Please reply to confirm."
    },
    %{
      "key" => "no_show_for_trial",
      "title" => "No Show for Trial",
      "body" =>
        "Hello {{candidate.name}}, we noticed you couldn't make it to your trial today. We hope everything is okay. Please let us know if you would like to reschedule for another day this week."
    },
    %{
      "key" => "rejected_post_trial",
      "title" => "Rejected Post Trial",
      "body" =>
        "Hello {{candidate.name}}, thank you for taking the time to attend the trial at The Salad House. After careful consideration, we have decided to move forward with other candidates for this role. We genuinely appreciate your effort and wish you the very best for your career ahead."
    },
    %{
      "key" => "offered",
      "title" => "Offered",
      "body" =>
        "Hello {{candidate.name}}, we are pleased to offer you the {{job.title}} role at The Salad House. The compensation is ₹[AMOUNT] per month and we would like you to start on [DATE]. Please confirm whether you would like to accept the offer."
    },
    %{
      "key" => "accepted",
      "title" => "Accepted",
      "body" =>
        "Hello {{candidate.name}}, wonderful — we are excited to have you joining The Salad House team. We will share the final joining details and documents required shortly. Welcome aboard!"
    },
    %{
      "key" => "hired",
      "title" => "Hired",
      "body" =>
        "Hello {{candidate.name}}, welcome to The Salad House. Your first day will be [DATE]. Please reach the kitchen by [TIME]. Kindly bring [DOCUMENTS] for onboarding. Looking forward to having you on the team."
    },
    %{
      "key" => "joined",
      "title" => "Joined",
      "body" =>
        "Hello {{candidate.name}}, hope your first few days at The Salad House are going well. Please reach out if you need anything or have any questions — we're here to help."
    },
    %{
      "key" => "on_hold",
      "title" => "On Hold",
      "body" =>
        "Hello {{candidate.name}}, your application for the {{job.title}} role at The Salad House is currently on hold while we evaluate other candidates. We will get back to you with an update in the next few days. Thank you for your patience."
    },
    %{
      "key" => "rejected",
      "title" => "Rejected",
      "body" =>
        "Hello {{candidate.name}}, thank you for your interest in the {{job.title}} role at The Salad House. After review, we have decided not to move forward with your application at this time. We appreciate the effort you put in and wish you the best in your job search."
    },
    %{
      "key" => "no_show",
      "title" => "No Show",
      "body" =>
        "Hello {{candidate.name}}, we noticed you did not check in today. We hope everything is okay — please let us know the reason and whether we should expect you tomorrow."
    },
    %{
      "key" => "withdrawn",
      "title" => "Withdrawn",
      "body" =>
        "Hello {{candidate.name}}, thank you for your time and interest in The Salad House. The application has been closed for now. Please feel free to reach out if you ever want to revisit the {{job.title}} role with us."
    }
  ]

  def default_template_seeds, do: @default_templates

  def seed_default_wa_templates(company_id) do
    results =
      Enum.map(@default_templates, fn attrs ->
        attrs = Map.put(attrs, "company_id", company_id)

        case Repo.get_by(WaTemplate, company_id: company_id, key: attrs["key"]) do
          nil -> %WaTemplate{} |> WaTemplate.changeset(attrs) |> Repo.insert()
          existing -> {:ok, existing}
        end
      end)

    if Enum.any?(results, fn r -> match?({:error, _}, r) end) do
      {:error, results}
    else
      {:ok, Enum.map(results, fn {:ok, t} -> t end)}
    end
  end

  def list_wa_templates(company_id) do
    WaTemplate
    |> where([t], t.company_id == ^company_id)
    |> order_by([t], asc: t.inserted_at)
    |> Repo.all()
  end

  def get_wa_template!(id), do: Repo.get!(WaTemplate, id)

  def create_wa_template(attrs) do
    %WaTemplate{} |> WaTemplate.changeset(attrs) |> Repo.insert()
  end

  def update_wa_template(%WaTemplate{} = t, attrs) do
    t |> WaTemplate.changeset(attrs) |> Repo.update()
  end

  def delete_wa_template(%WaTemplate{} = t), do: Repo.delete(t)

  defp maybe_active(q, opts) do
    cond do
      Keyword.get(opts, :include_all, false) ->
        q

      Keyword.get(opts, :include_suspended, false) ->
        where(q, [r], r.status != "deleted")

      true ->
        where(q, [r], r.status == "active")
    end
  end
end
