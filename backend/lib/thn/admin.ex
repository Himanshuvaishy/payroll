defmodule Thn.Admin do
  @moduledoc """
  Admin-only views and operations. Every read function here returns the FULL
  graph for one entity so admin pages can render without making 10 follow-up
  requests. Every write function logs to `Thn.AdminAudit` before returning.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Accounts
  alias Thn.Accounts.User
  alias Thn.Companies
  alias Thn.Companies.{Company, EmployerProfile, CompanyMember}
  alias Thn.Jobs
  alias Thn.Jobs.Job
  alias Thn.Applications
  alias Thn.Applications.Application
  alias Thn.Candidates
  alias Thn.Candidates.Document, as: CandidateDocument
  alias Thn.AdminAudit

  # ── Reads ───────────────────────────────────────────────────────────

  @doc "All companies including suspended and deleted, with city + counts."
  def list_companies(opts \\ []) do
    list = Companies.list_companies(include_all: true)

    counts =
      from(j in Job,
        group_by: j.company_id,
        select: {j.company_id, count(j.id)}
      )
      |> Repo.all()
      |> Map.new()

    app_counts =
      from(a in Application,
        join: j in assoc(a, :job),
        group_by: j.company_id,
        select: {j.company_id, count(a.id)}
      )
      |> Repo.all()
      |> Map.new()

    team_counts =
      from(ep in EmployerProfile,
        group_by: ep.company_id,
        select: {ep.company_id, count(ep.id)}
      )
      |> Repo.all()
      |> Map.new()

    list
    |> Enum.map(fn c ->
      Map.merge(c, %{
        job_count: Map.get(counts, c.id, 0),
        applicant_count: Map.get(app_counts, c.id, 0),
        team_count: Map.get(team_counts, c.id, 0)
      })
    end)
    |> apply_filter(opts)
  end

  defp apply_filter(list, opts) do
    list
    |> filter_status(opts[:status])
    |> filter_search(opts[:q])
  end

  defp filter_status(list, nil), do: list
  defp filter_status(list, ""), do: list
  defp filter_status(list, status), do: Enum.filter(list, &(&1.status == status))

  defp filter_search(list, nil), do: list
  defp filter_search(list, ""), do: list

  defp filter_search(list, q) do
    ql = String.downcase(q)
    Enum.filter(list, fn c ->
      String.contains?(String.downcase(c.name || ""), ql) or
        String.contains?(String.downcase((c.city && c.city.name) || ""), ql)
    end)
  end

  @doc "Full company graph for /admin/companies/[id]."
  def get_company_full(id) do
    case Companies.get_company(id) do
      nil ->
        nil

      c ->
        team =
          from(ep in EmployerProfile,
            where: ep.company_id == ^id,
            preload: :user
          )
          |> Repo.all()

        members =
          from(m in CompanyMember,
            where: m.company_id == ^id,
            preload: :user
          )
          |> Repo.all()

        jobs =
          Jobs.list_jobs(
            company_id: id,
            include_drafts: true,
            include_expired: true,
            include_deleted_companies: true
          )

        app_total =
          from(a in Application,
            join: j in assoc(a, :job),
            where: j.company_id == ^id,
            select: count(a.id)
          )
          |> Repo.one()

        %{
          company: c,
          team: team,
          members: members,
          jobs: jobs,
          applicant_count: app_total
        }
    end
  end

  @doc "All users including disabled, with counts."
  def list_users(opts \\ []) do
    base = from u in User, order_by: [desc: u.inserted_at]

    base =
      case opts[:role] do
        nil -> base
        "" -> base
        role -> from u in base, where: ^role in u.roles
      end

    base =
      case opts[:active] do
        nil -> base
        "active" -> from u in base, where: u.active == true
        "disabled" -> from u in base, where: u.active == false
        _ -> base
      end

    base =
      case opts[:q] do
        q when is_binary(q) and q != "" ->
          like = "%" <> String.downcase(q) <> "%"

          from u in base,
            where:
              fragment("lower(coalesce(?, '')) like ?", u.name, ^like) or
                fragment("lower(coalesce(?, '')) like ?", u.phone, ^like) or
                fragment("lower(coalesce(?, '')) like ?", u.email, ^like)

        _ ->
          base
      end

    Repo.all(base)
  end

  @doc "Full user graph for /admin/users/[id]."
  def get_user_full(id) do
    case Accounts.get_user(id) do
      nil ->
        nil

      u ->
        candidate_profile = Candidates.get_profile_by_user(u.id)
        employer_profile = Companies.get_employer_profile_for_user(u.id)
        applications = Applications.list_for_candidate(u.id)

        documents =
          from(d in CandidateDocument, where: d.user_id == ^u.id, order_by: [desc: d.inserted_at])
          |> Repo.all()

        team_memberships =
          from(m in CompanyMember,
            where: m.user_id == ^u.id,
            preload: :company
          )
          |> Repo.all()

        %{
          user: u,
          candidate_profile: candidate_profile,
          employer_profile: employer_profile,
          applications: applications,
          documents: documents,
          team_memberships: team_memberships
        }
    end
  end

  @doc "Full job graph for /admin/jobs/[id]."
  def get_job_full(id) do
    case Jobs.get_job(id) do
      nil ->
        nil

      j ->
        applicants = Applications.list_for_company(j.company_id, job_id: j.id)
        %{job: j, applicants: applicants}
    end
  end

  @doc "Global applications list with filters."
  def list_applications(opts \\ []) do
    base =
      from a in Application,
        join: j in assoc(a, :job),
        preload: [job: [:company, :city, :department], candidate: :candidate_profile, answers: :screening_question],
        order_by: [desc: a.inserted_at]

    base = if opts[:company_id], do: from([_a, j] in base, where: j.company_id == ^opts[:company_id]), else: base
    base = if opts[:job_id], do: from([a, _] in base, where: a.job_id == ^opts[:job_id]), else: base
    base = if opts[:status] not in [nil, ""], do: from([a, _] in base, where: a.status == ^opts[:status]), else: base
    base = if opts[:from], do: from([a, _] in base, where: a.inserted_at >= ^opts[:from]), else: base
    base = if opts[:to], do: from([a, _] in base, where: a.inserted_at <= ^opts[:to]), else: base

    Repo.all(base)
  end

  # ── Writes (all logged) ─────────────────────────────────────────────

  def disable_user(admin_id, %User{} = u, opts \\ []) do
    {:ok, updated} = Accounts.update_user(u, %{active: false})
    AdminAudit.log(admin_id, "user.disable", "user",
      target_id: u.id, before: %{active: u.active}, after: %{active: false}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  def enable_user(admin_id, %User{} = u, opts \\ []) do
    {:ok, updated} = Accounts.update_user(u, %{active: true})
    AdminAudit.log(admin_id, "user.enable", "user",
      target_id: u.id, before: %{active: u.active}, after: %{active: true}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  def grant_admin(admin_id, %User{} = u, opts \\ []) do
    new_roles = Enum.uniq(u.roles ++ ["admin"])
    {:ok, updated} = Accounts.update_user(u, %{roles: new_roles, active_role: u.active_role || "admin"})
    AdminAudit.log(admin_id, "user.grant_admin", "user",
      target_id: u.id, before: %{roles: u.roles}, after: %{roles: new_roles}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  def revoke_admin(admin_id, %User{} = u, opts \\ []) do
    new_roles = Enum.reject(u.roles, &(&1 == "admin"))
    # Don't allow last admin to revoke themselves out.
    admin_count =
      from(usr in User, where: "admin" in usr.roles, select: count(usr.id))
      |> Repo.one()

    if admin_count <= 1 and "admin" in u.roles do
      {:error, :last_admin}
    else
      new_active = if u.active_role == "admin", do: List.first(new_roles), else: u.active_role
      {:ok, updated} = Accounts.update_user(u, %{roles: new_roles, active_role: new_active})

      AdminAudit.log(admin_id, "user.revoke_admin", "user",
        target_id: u.id, before: %{roles: u.roles}, after: %{roles: new_roles}, reason: opts[:reason],
        impersonating_user_id: opts[:impersonating_user_id]
      )

      {:ok, updated}
    end
  end

  def soft_delete_company(admin_id, %Company{} = c, opts \\ []) do
    {:ok, updated} = Companies.soft_delete_company(c)
    AdminAudit.log(admin_id, "company.delete", "company",
      target_id: c.id, before: %{status: c.status}, after: %{status: "deleted"}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  def restore_company(admin_id, %Company{} = c, opts \\ []) do
    {:ok, updated} = Companies.activate_company(c)
    AdminAudit.log(admin_id, "company.restore", "company",
      target_id: c.id, before: %{status: c.status}, after: %{status: "active"}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  def suspend_company(admin_id, %Company{} = c, opts \\ []) do
    {:ok, updated} = Companies.suspend_company(c)
    AdminAudit.log(admin_id, "company.suspend", "company",
      target_id: c.id, before: %{status: c.status}, after: %{status: "suspended"}, reason: opts[:reason],
      impersonating_user_id: opts[:impersonating_user_id]
    )
    {:ok, updated}
  end

  @doc "Bulk update application statuses. Returns count updated. All-or-nothing transaction."
  def bulk_update_application_status(admin_id, ids, status, opts \\ []) when is_list(ids) do
    Repo.transaction(fn ->
      apps = Repo.all(from a in Application, where: a.id in ^ids)

      Enum.each(apps, fn a ->
        case Applications.update_status(a, status, admin_id) do
          {:ok, _updated} ->
            AdminAudit.log(admin_id, "application.bulk_status", "application",
              target_id: a.id, before: %{status: a.status}, after: %{status: status},
              reason: opts[:reason], impersonating_user_id: opts[:impersonating_user_id]
            )

          {:error, cs} ->
            # Roll back the whole batch — better to fail the whole bulk
            # action than to half-apply it. The frontend retries.
            Repo.rollback({:row_failed, a.id, cs})
        end
      end)

      length(apps)
    end)
  end

  @doc """
  Mint an impersonation JWT for `target_user` on behalf of `admin_user`.
  TTL is 60 minutes (vs 30 days for normal). The `impersonator_id` claim
  threads through every API call so the audit log records both identities.
  """
  def impersonate(admin_user, target_user) do
    case Thn.Guardian.encode_and_sign(
           target_user,
           %{"active_role" => target_user.active_role, "impersonator_id" => admin_user.id},
           ttl: {60, :minutes}
         ) do
      {:ok, token, _claims} ->
        AdminAudit.log(admin_user.id, "user.impersonate", "user",
          target_id: target_user.id,
          after: %{target_phone: target_user.phone, target_role: target_user.active_role}
        )

        {:ok, token, target_user}

      err ->
        err
    end
  end
end
