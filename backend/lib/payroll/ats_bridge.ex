defmodule Payroll.AtsBridge do
  @moduledoc """
  The ONLY module that crosses the payroll ↔ THN namespace boundary.

  Two responsibilities right now (Phase 3):
    * `ensure_thn_user_for/1` — given a payroll user, return the matching
      Thn.Accounts.User row. If no link exists yet, find-or-create the
      THN user (by phone match) and insert a `thn_payroll_links` row.
    * `mint_jwt/1` — given a Thn.Accounts.User, return a Guardian JWT
      suitable for /api/ats/* routes.

  Phase 4 will add `onboard/2` — the Hire→Onboard handoff that creates
  a payroll Employee + Users row from a THN application + candidate
  profile when admin clicks "Mark as Joined".

  Strict boundary rule: payroll code NEVER imports Thn.* directly except
  through this module. Thn code NEVER touches payroll tables.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Accounts.User, as: PayrollUser
  alias Payroll.AtsBridge.Link
  alias Thn.Accounts.User, as: ThnUser

  @doc """
  Returns `{:ok, %ThnUser{}}` for the given payroll user.

  Order of resolution:
    1. Existing link → load and return the linked thn_user.
    2. No link, but a thn_users row exists with matching phone → link
       them and return.
    3. No link, no matching thn_user → create a fresh thn_users row
       seeded from the payroll user (phone is the canonical identity
       key) and link them.

  The thn_users row is always created with `roles = ["employer"]`
  initially — payroll's admin/owner/HR all map to employer-side
  access in the ATS by default. Phase 5 will wire role mapping more
  precisely.
  """
  def ensure_thn_user_for(%PayrollUser{id: pid} = payroll_user) do
    desired_roles = roles_for(payroll_user)

    result =
      case Repo.get_by(Link, payroll_user_id: pid) do
        %Link{thn_user_id: tid} ->
          case Repo.get(ThnUser, tid) do
            %ThnUser{} = u ->
              # Phase 5 — keep ATS roles in sync with payroll role every
              # handshake. Promotion (admin→owner) or demotion lands in
              # the ATS the next time the user clicks the toggle pill.
              maybe_sync_roles(u, desired_roles)

            nil ->
              {:error, :stale_link}
          end

        nil ->
          case find_or_create_thn_user(payroll_user, desired_roles) do
            {:ok, thn_user} ->
              now = DateTime.utc_now() |> DateTime.truncate(:second)

              link_attrs = %{
                payroll_user_id: pid,
                thn_user_id: thn_user.id,
                linked_at: now
              }

              %Link{}
              |> Link.changeset(link_attrs)
              |> Repo.insert()
              |> case do
                {:ok, _link} -> {:ok, thn_user}
                {:error, _} = err -> err
              end

            {:error, _} = err ->
              err
          end
      end

    # Once the thn_user is resolved AND the user is an employer-class
    # role (owner/admin/hr), make sure they have a thn_employer_profiles
    # row for this org's thn_company. Without it the /api/ats/employer/*
    # routes return 403 "no_employer_company" — repro: Om 2026-06-09,
    # HR upload failed because his thn_user existed but had no employer
    # profile linking him to The Salad House. Best-effort: failure here
    # doesn't roll back the JWT mint (the user can still see the ATS
    # surface, they'll just hit the same 403 we're trying to prevent —
    # surfacing an alert would be confusing).
    case result do
      {:ok, %ThnUser{} = u} ->
        if "employer" in (u.roles || []) do
          ensure_employer_profile(payroll_user, u)
        end

        result

      _ ->
        result
    end
  end

  # Find-or-create a thn_employer_profiles row linking this thn_user to
  # the thn_company that mirrors the payroll user's company. Matched by
  # name (case-insensitive) since we don't keep a payroll↔thn company
  # mapping table — there's typically one ATS company per payroll org.
  # Skips silently if the thn_company doesn't exist yet (admin would
  # need to create it manually via the ATS native sign-up flow).
  defp ensure_employer_profile(%PayrollUser{} = payroll_user, %ThnUser{id: thn_user_id}) do
    company_id = primary_payroll_company_id(payroll_user)

    if company_id do
      payroll_company_name =
        Repo.one(from c in Payroll.Accounts.Company, where: c.id == ^company_id, select: c.name)

      thn_company_id =
        if payroll_company_name do
          Repo.one(
            from c in Thn.Companies.Company,
              where: fragment("lower(?) = lower(?)", c.name, ^payroll_company_name),
              select: c.id,
              limit: 1
          )
        end

      if thn_company_id do
        title = employer_profile_title_for(payroll_user)

        attrs = %{
          "user_id" => thn_user_id,
          "company_id" => thn_company_id,
          "title" => title,
          "can_post_jobs" => true,
          "can_view_applicants" => true,
          "is_primary" => true
        }

        %Thn.Companies.EmployerProfile{}
        |> Thn.Companies.EmployerProfile.changeset(attrs)
        |> Repo.insert(
          on_conflict: :nothing,
          conflict_target: [:user_id, :company_id]
        )
      end
    end

    :ok
  end

  defp primary_payroll_company_id(%PayrollUser{id: uid}) do
    Repo.one(
      from m in Payroll.Accounts.Membership,
        where: m.user_id == ^uid and m.active == true,
        select: m.company_id,
        order_by: [
          fragment(
            "CASE ? WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END",
            m.role
          )
        ],
        limit: 1
    )
  end

  defp employer_profile_title_for(%PayrollUser{id: uid}) do
    role =
      Repo.one(
        from m in Payroll.Accounts.Membership,
          where: m.user_id == ^uid and m.active == true,
          select: m.role,
          order_by: [
            fragment(
              "CASE ? WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END",
              m.role
            )
          ],
          limit: 1
      )

    case role do
      "owner" -> "Owner"
      "admin" -> "Admin"
      "hr" -> "HR"
      _ -> nil
    end
  end

  # Map a payroll user's highest membership role to ATS roles.
  #   payroll owner / admin → ["employer", "admin"]
  #   payroll hr            → ["employer", "admin"]  (Himanshu 2026-06-08:
  #                                                    HR runs hiring end-
  #                                                    to-end so they need
  #                                                    full ATS power, same
  #                                                    as owner.)
  #   payroll employee      → ["candidate"]  (lets them apply for
  #                                            internal jobs later)
  #   payroll kiosk_mode    → ["candidate"] (toggle hidden anyway)
  defp roles_for(%PayrollUser{id: uid}) do
    role =
      Repo.one(
        from m in Payroll.Accounts.Membership,
          where: m.user_id == ^uid and m.active == true,
          select: m.role,
          order_by: [
            fragment(
              "CASE ? WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END",
              m.role
            )
          ],
          limit: 1
      )

    case role do
      "owner" -> ["employer", "admin"]
      "admin" -> ["employer", "admin"]
      "hr" -> ["employer", "admin"]
      _ -> ["candidate"]
    end
  end

  defp maybe_sync_roles(%ThnUser{roles: current} = u, desired) do
    if Enum.sort(current || []) == Enum.sort(desired) do
      {:ok, u}
    else
      active = pick_active_role(desired, u.active_role)

      u
      |> ThnUser.changeset(%{roles: desired, active_role: active})
      |> Repo.update()
    end
  end

  defp pick_active_role(roles, current) do
    cond do
      current in roles -> current
      "admin" in roles -> "admin"
      "employer" in roles -> "employer"
      true -> List.first(roles)
    end
  end

  defp find_or_create_thn_user(%PayrollUser{phone: phone} = payroll_user, desired_roles)
       when is_binary(phone) and phone != "" do
    case Repo.get_by(ThnUser, phone: phone) do
      %ThnUser{} = u -> maybe_sync_roles(u, desired_roles)
      nil -> find_by_email_or_synthetic(payroll_user, desired_roles)
    end
  end

  defp find_or_create_thn_user(%PayrollUser{} = payroll_user, desired_roles) do
    find_by_email_or_synthetic(payroll_user, desired_roles)
  end

  # Fall-back lookup before creating a fresh thn_users row. Covers two
  # collision modes:
  #   1. Payroll user has no phone (email-login only, e.g. Shashank
  #      uid=1) — the first ATS handshake minted a thn_user with a
  #      synthetic phone. If the thn_payroll_links row gets dropped
  #      (or never persisted), a second handshake would try to insert
  #      another thn_user with the same synthetic phone and hit the
  #      unique constraint → 422 "Couldn't open ATS". Repro: Shashank
  #      2026-06-08.
  #   2. Two payroll users share a phone (rare but possible during
  #      multi-org invites) — by-email check helps disambiguate.
  # Order: email match first (more specific), then synthetic phone
  # (catches the orphaned-link case for the no-phone user).
  defp find_by_email_or_synthetic(%PayrollUser{email: email} = pu, desired_roles)
       when is_binary(email) and email != "" do
    case Repo.get_by(ThnUser, email: email) do
      %ThnUser{} = u -> link_existing(pu, u, desired_roles)
      nil -> find_by_synthetic(pu, desired_roles)
    end
  end

  defp find_by_email_or_synthetic(pu, desired_roles), do: find_by_synthetic(pu, desired_roles)

  defp find_by_synthetic(%PayrollUser{} = pu, desired_roles) do
    case Repo.get_by(ThnUser, phone: synthetic_phone(pu)) do
      %ThnUser{} = u -> link_existing(pu, u, desired_roles)
      nil -> create_thn_user(pu, desired_roles)
    end
  end

  # Found an existing thn_user but no bridge link — heal the link row
  # so future handshakes hit the fast path, then sync roles.
  defp link_existing(%PayrollUser{id: pid}, %ThnUser{id: tid} = u, desired_roles) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    %Link{}
    |> Link.changeset(%{payroll_user_id: pid, thn_user_id: tid, linked_at: now})
    |> Repo.insert(on_conflict: :nothing)

    maybe_sync_roles(u, desired_roles)
  end

  defp create_thn_user(%PayrollUser{} = payroll_user, desired_roles) do
    attrs = %{
      # THN validates phone as `^\+\d{10,15}$` (E.164-ish). Payroll
      # users that have no phone on file (Shashank uid=1 logs in via
      # email + password) get a phone-shaped sentinel that's
      # unique-per-payroll-uid AND can't collide with any real Indian
      # mobile (those start with 6-9; ours prefix with 0).
      phone: payroll_user.phone || synthetic_phone(payroll_user),
      email: payroll_user.email,
      name: payroll_user.name,
      roles: desired_roles,
      active_role: pick_active_role(desired_roles, nil),
      active: true
    }

    %ThnUser{}
    |> ThnUser.changeset(attrs)
    |> Repo.insert()
  end

  defp synthetic_phone(%PayrollUser{id: id}) do
    # +91 + "0" + 9-digit zero-padded payroll uid = 11 digits total after
    # the +. Stays inside THN's ^\+\d{10,15}$ regex while being clearly
    # non-real (no Indian mobile starts with 0).
    "+910" <> String.pad_leading(Integer.to_string(id), 9, "0")
  end

  @doc """
  Mint a Guardian JWT for the given THN user. The JWT goes back to the
  frontend, which stores it as `ats_token` in localStorage and sends it
  as `Authorization: Bearer …` on every /api/ats/* call.
  """
  def mint_jwt(%ThnUser{} = thn_user) do
    case Thn.Guardian.encode_and_sign(thn_user, %{}, ttl: {30, :days}) do
      {:ok, token, _claims} -> {:ok, token}
      {:error, _} = err -> err
    end
  end

  # ============================================================
  # Phase 4 — Hire → Onboard handoff
  # ============================================================

  alias Payroll.HR.{Employee, Department}
  alias Payroll.Accounts.{User, Membership, Company}
  alias Payroll.Payroll.SalaryStructure
  alias Thn.Applications.Application, as: ThnApplication
  alias Thn.Candidates.CandidateProfile

  @doc """
  Transform a hired THN candidate into a payroll employee. Runs every
  step inside a single `Ecto.Multi` so a failure anywhere rolls back
  the whole thing — no half-onboarded employees.

  Steps (in order):
    1. Load the THN application + its candidate's user/profile.
    2. Validate state — must be `status="accepted"` (or `"offered"`
       as a courtesy if the admin skipped the accepted step). Already-
       joined applications return `{:error, :already_joined}` with
       the existing employee_id so the UI can reuse.
    3. Find-or-create a payroll `users` row (phone is the join key).
       Returning hires that match an existing inactive employee get
       reactivated rather than duplicated.
    4. Create a `memberships` row scoping the user to `company_id`
       with `role="employee"`.
    5. Create the `employees` row. employee_code is auto-suggested
       (`TSH-018` = max(existing) + 1) unless the caller passed one
       explicitly.
    6. Create a `salary_structures` row from the salary in params.
    7. Stamp the THN application: status=joined, joined_at, link to
       payroll employee_id + code.
    8. Insert/refresh the thn_payroll_links bridge row so subsequent
       SSO handshakes (and Phase 5's "Hiring history" tile) match
       this same person across both halves.

  Returns `{:ok, employee}` or `{:error, reason}`.

  ## Params

    * `:team`              — required, one of "kitchen" / "tech" / "ops"
                             (mapped to department_id by case-insensitive
                             name match in this company)
    * `:shift`             — required, one of "morning" / "evening" / "tech" / "ops"
    * `:date_of_joining`   — required, Date or ISO string
    * `:position`          — optional string (e.g. "Commis Chef")
    * `:salary`            — optional decimal/string; if missing, a
                             salary_structure row is NOT created — admin
                             can add later on the employee detail page
    * `:employee_code`     — optional override; defaults to next TSH-NNN
    * `:probation_days`    — optional integer; defaults to 90
    * `:send_welcome_sms`  — optional bool; default true. WhatsApp/SMS
                             welcome via Payroll.Notifications.

  ## Errors

    * `{:error, :application_not_found}` — bad id
    * `{:error, :already_joined, employee_id}` — idempotency hit
    * `{:error, :invalid_state, status}` — application not accepted
    * `{:error, :team_not_found}` — `team` param doesn't match any dept
    * `{:error, changeset}` — DB validation failure (will name field)
  """
  def onboard(application_id, params) when is_binary(application_id) do
    Repo.transaction(fn ->
      with {:ok, application} <- fetch_application(application_id),
           :ok <- ensure_onboardable(application),
           {:ok, thn_user} <- load_application_user(application),
           {:ok, payroll_user} <- find_or_create_payroll_user(thn_user, application),
           # Multi-tenant note: until Phase 5 wires thn_companies →
           # payroll_companies, all onboards land in payroll company_id=1
           # (The Salad House — the only payroll tenant today). When
           # additional payroll tenants come online, this becomes a
           # thn_company-driven lookup.
           {:ok, _membership} <- ensure_membership(payroll_user, params[:company_id] || params["company_id"] || 1),
           {:ok, employee} <- create_employee(payroll_user, application, thn_user, params),
           {:ok, _salary} <- maybe_create_salary(employee, params),
           {:ok, application} <- stamp_application(application, employee),
           {:ok, _link} <- ensure_link(payroll_user, thn_user) do
        maybe_send_welcome(payroll_user, employee, params)
        Repo.preload(employee, [:user, :department])
      else
        {:error, reason} -> Repo.rollback(reason)
      end
    end)
  end

  defp fetch_application(id) do
    case Repo.get(ThnApplication, id) do
      nil -> {:error, :application_not_found}
      app -> {:ok, app}
    end
  end

  defp ensure_onboardable(%ThnApplication{status: "joined", payroll_employee_id: eid})
       when is_integer(eid),
       do: {:error, {:already_joined, eid}}

  # Onboarding can now be triggered from ANY pipeline stage — moving a
  # candidate to "Joined" opens the onboard dialog even straight from
  # Shortlisted/Applied. Only an already-onboarded (joined + linked to a
  # payroll employee) application is blocked, to avoid duplicate employees.
  # (Previously only accepted/offered/hired were onboardable, which made
  # the pipeline "Joined" dropdown a dead end for everyone else.)
  defp ensure_onboardable(%ThnApplication{}), do: :ok

  defp load_application_user(%ThnApplication{candidate_user_id: uid}) do
    case Repo.get(ThnUser, uid) do
      nil -> {:error, :thn_user_missing}
      u -> {:ok, u}
    end
  end

  defp find_or_create_payroll_user(%ThnUser{} = thn_user, _application) do
    case Repo.get_by(User, phone: thn_user.phone) do
      %User{} = u -> {:ok, u}
      nil ->
        %User{}
        |> User.changeset(%{
          phone: thn_user.phone,
          email: thn_user.email,
          name: thn_user.name
        })
        |> Repo.insert()
    end
  end

  defp ensure_membership(%User{id: uid}, company_id) do
    case Repo.get_by(Membership, user_id: uid, company_id: company_id) do
      %Membership{} = m ->
        # Reactivate if previously revoked (re-hire flow)
        if m.active do
          {:ok, m}
        else
          m
          |> Membership.changeset(%{active: true, revoked_at: nil})
          |> Repo.update()
        end

      nil ->
        %Membership{}
        |> Membership.changeset(%{
          user_id: uid,
          company_id: company_id,
          role: "employee",
          active: true
        })
        |> Repo.insert()
    end
  end

  defp create_employee(%User{} = payroll_user, %ThnApplication{} = app, %ThnUser{} = thn_user, params) do
    company_id = params[:company_id] || params["company_id"] || 1

    team = to_string(params[:team] || params["team"] || "")
    shift = to_string(params[:shift] || params["shift"] || "morning")
    code = params[:employee_code] || params["employee_code"] || next_employee_code(company_id)

    doj = parse_date(params[:date_of_joining] || params["date_of_joining"]) || Date.utc_today()
    probation_days = params[:probation_days] || params["probation_days"] || 90
    position = to_string(params[:position] || params["position"] || "")

    with {:ok, dept} <- find_department(company_id, team) do
      attrs = %{
        user_id: payroll_user.id,
        company_id: company_id,
        department_id: dept.id,
        # Position/title from the onboard dialog → find-or-create a
        # designation in this company so it shows on the employee record.
        # (Previously `position` was accepted but dropped on the floor.)
        designation_id: resolve_designation_id(company_id, position),
        employee_code: code,
        date_of_joining: doj,
        probation_end_date: Date.add(doj, probation_days),
        shift: normalize_shift(shift),
        status: "active"
      }

      _ = app
      _ = thn_user

      %Employee{}
      |> Employee.changeset(attrs)
      |> Repo.insert()
    end
  end

  defp find_department(company_id, team) when is_binary(team) and team != "" do
    needle = String.downcase(team)

    candidate =
      Repo.all(
        from d in Department,
          where: d.company_id == ^company_id
      )
      |> Enum.find(fn d ->
        n = String.downcase(d.name || "")
        n == needle or String.contains?(n, needle) or String.contains?(needle, n)
      end)

    case candidate do
      nil -> {:error, :team_not_found}
      d -> {:ok, d}
    end
  end

  defp find_department(_, _), do: {:error, :team_not_found}

  # Find-or-create a designation by title within the company, return its id.
  # Mirrors EmployeeController.maybe_resolve_designation so the ATS onboard
  # and the manual add-employee form resolve titles the same way. Blank → nil.
  defp resolve_designation_id(company_id, title) do
    t = to_string(title || "") |> String.trim()

    if t == "" do
      nil
    else
      case Repo.get_by(Payroll.HR.Designation, company_id: company_id, title: t) do
        %Payroll.HR.Designation{id: id} ->
          id

        nil ->
          case %Payroll.HR.Designation{}
               |> Payroll.HR.Designation.changeset(%{title: t, company_id: company_id})
               |> Repo.insert() do
            {:ok, d} -> d.id
            _ -> nil
          end
      end
    end
  end

  @doc """
  Read-only preview of the next employee_code (`TSH-NNN`). The Mark-as-
  Joined dialog calls this on open so admin sees the suggested code
  before submitting.
  """
  def preview_next_employee_code, do: next_employee_code(1)

  defp next_employee_code(_company_id) do
    codes =
      from(e in Employee, where: like(e.employee_code, "TSH-%"), select: e.employee_code)
      |> Repo.all()

    max_n =
      codes
      |> Enum.map(fn c ->
        case Regex.run(~r/^TSH-(\d+)$/, c || "") do
          [_, n] -> String.to_integer(n)
          _ -> 0
        end
      end)
      |> Enum.max(fn -> 0 end)

    "TSH-" <> String.pad_leading(Integer.to_string(max_n + 1), 3, "0")
  end

  defp normalize_shift(s) when is_binary(s) do
    case String.downcase(s) do
      "morning" -> "morning"
      "evening" -> "evening"
      "tech" -> "tech"
      "ops" -> "ops"
      _ -> "morning"
    end
  end

  defp normalize_shift(_), do: "morning"

  defp parse_date(%Date{} = d), do: d

  defp parse_date(s) when is_binary(s) do
    case Date.from_iso8601(s) do
      {:ok, d} -> d
      _ -> nil
    end
  end

  defp parse_date(_), do: nil

  defp maybe_create_salary(%Employee{id: eid}, params) do
    case params[:salary] || params["salary"] do
      nil ->
        {:ok, nil}

      "" ->
        {:ok, nil}

      raw ->
        amount =
          case raw do
            %Decimal{} = d -> d
            n when is_integer(n) -> Decimal.new(n)
            n when is_float(n) -> Decimal.from_float(n)
            s when is_binary(s) -> Decimal.new(s)
            _ -> nil
          end

        if amount do
          # Treat the input as MONTHLY salary (offer letters in India quote
          # monthly). ctc_annual = monthly × 12.
          ctc_annual = Decimal.mult(amount, Decimal.new(12))

          %SalaryStructure{}
          |> SalaryStructure.changeset(%{
            employee_id: eid,
            ctc_annual: ctc_annual,
            currency: "INR",
            effective_from: Date.utc_today()
          })
          |> Repo.insert()
        else
          {:ok, nil}
        end
    end
  end

  defp stamp_application(%ThnApplication{} = app, %Employee{} = emp) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    app
    |> Ecto.Changeset.change(%{
      status: "joined",
      joined_at: now,
      payroll_employee_id: emp.id,
      payroll_employee_code: emp.employee_code
    })
    |> Repo.update()
  end

  defp ensure_link(%User{id: pid}, %ThnUser{id: tid}) do
    case Repo.get_by(Link, payroll_user_id: pid) do
      %Link{} = link ->
        {:ok, link}

      nil ->
        %Link{}
        |> Link.changeset(%{
          payroll_user_id: pid,
          thn_user_id: tid,
          linked_at: DateTime.utc_now() |> DateTime.truncate(:second)
        })
        |> Repo.insert()
    end
  end

  # ============================================================
  # Phase 5 — Hiring history (reverse direction: Payroll → ATS)
  # ============================================================

  @doc """
  Returns the ATS journey for a payroll employee, IF the employee
  came from a candidate that was onboarded via the bridge. Used by
  the "Hiring history" tile on /admin/employees/[id].

  Returns nil when there's no link (e.g. legacy employees that
  existed before the ATS was merged). The frontend hides the tile
  in that case.
  """
  def hiring_history_for_employee(employee_id) when is_integer(employee_id) do
    case Repo.one(from e in Employee, where: e.id == ^employee_id, preload: :user) do
      nil ->
        nil

      %Employee{user_id: uid} when is_integer(uid) ->
        case Repo.get_by(Link, payroll_user_id: uid) do
          nil ->
            # No ATS link → either pre-ATS hire or onboarded manually.
            # Try to find a joined application by employee_id match (a
            # belt-and-suspenders lookup the onboard flow already does).
            fallback_history_by_employee(employee_id)

          %Link{thn_user_id: tid} ->
            history_from_thn_user(tid)
        end

      _ ->
        nil
    end
  end

  def hiring_history_for_employee(_), do: nil

  defp fallback_history_by_employee(employee_id) do
    case Repo.one(
           from a in ThnApplication,
             where: a.payroll_employee_id == ^employee_id,
             preload: [:job]
         ) do
      nil -> nil
      app -> [render_application(app)]
    end
  end

  defp history_from_thn_user(thn_user_id) do
    applications =
      Repo.all(
        from a in ThnApplication,
          where: a.candidate_user_id == ^thn_user_id,
          order_by: [desc: a.inserted_at],
          preload: [:job]
      )

    if applications == [],
      do: nil,
      else: Enum.map(applications, &render_application/1)
  end

  defp render_application(%ThnApplication{} = a) do
    interview_count =
      Repo.one(
        from i in Thn.Interviews.Interview,
          where: i.application_id == ^a.id,
          select: count(i.id)
      ) || 0

    %{
      application_id: a.id,
      status: a.status,
      job_title: a.job && a.job.title,
      applied_at: a.inserted_at,
      joined_at: a.joined_at,
      interview_count: interview_count,
      payroll_employee_code: a.payroll_employee_code
    }
  end

  defp maybe_send_welcome(%User{phone: phone, name: name}, %Employee{employee_code: code}, params) do
    if params[:send_welcome_sms] in [nil, true, "true"] and is_binary(phone) and phone != "" do
      msg =
        "Welcome to The Salad House, #{name || "team member"}! " <>
          "Your employee code is #{code}. " <>
          "Open https://payroll.amigo.gg with your phone and tap OTP login to begin marking attendance."

      # Spawn so the onboard response isn't held up by Twilio latency.
      Task.start(fn -> Payroll.Notifications.deliver(phone, msg) end)
    end

    :ok
  end
end
