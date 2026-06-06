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
  @default_templates [
    %{
      "key" => "shortlisted",
      "title" => "Shortlisted",
      "body" =>
        "Hi {{name}}, congratulations! You have been shortlisted for the {{job_title}} position. We'd like to schedule an interview. Please confirm your availability."
    },
    %{
      "key" => "accepted",
      "title" => "Accepted",
      "body" =>
        "Hi {{name}}, we are pleased to inform you that you have been selected for the {{job_title}} position. Please reply to confirm your acceptance."
    },
    %{
      "key" => "general",
      "title" => "General",
      "body" => "Hi {{name}}, this is regarding your application for the {{job_title}} position."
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
