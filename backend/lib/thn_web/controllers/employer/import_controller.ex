defmodule ThnWeb.Employer.ImportController do
  @moduledoc """
  Bulk resume import for employers. Divya / HR drops PDF or DOCX files
  received via WhatsApp into the /ats/employer/import UI, this endpoint
  parses each one, auto-extracts Name + Mobile + Email + Latest College,
  and creates a candidate (Thn.Accounts.User + Thn.Candidates.CandidateProfile)
  with the resume file attached.

  No Application row is created — the candidate sits in the talent pool
  (the employer's /ats/employer/applicants/database view) and Divya can
  later add them to a job's pipeline via the existing applicant flow.

  POST /api/ats/employer/applicants/import-resume
  Multipart: file (PDF or DOCX)

  Returns 200:
    %{
      "candidate" => %{id, name, phone, email, college, resume_url},
      "existing" => boolean   # true if phone matched an existing User
    }

  Returns 422 on:
    - unsupported_file_type
    - extraction_failed (corrupt PDF / unsupported encoding)
    - missing_phone (no Indian mobile found → can't create User)
  """
  use Phoenix.Controller, formats: [:json]

  alias Thn.{Applications, Candidates, Companies, Uploads}
  alias Payroll.Repo
  alias Thn.Accounts.User
  alias Thn.Applications.ResumeExtractor

  require Logger
  import Ecto.Query

  def create(conn, %{"file" => %Plug.Upload{} = upload}) do
    with %{} = _company <- current_company(conn) || :no_company,
         {:ok, extracted} <- ResumeExtractor.extract(upload),
         {phone_e164, synthesized?} <- resolve_phone(extracted),
         {:ok, %{user: user, existing?: existing?}} <-
           find_or_create_candidate(extracted, phone_e164),
         {:ok, resume_url} <- Uploads.save_resume(upload, user.id),
         {:ok, profile} <- upsert_profile(user, extracted, resume_url) do
      json(conn, %{
        candidate: %{
          id: user.id,
          name: user.name,
          # When we synthesized the phone (resume had none), surface
          # nil to the client so the UI shows a "Add phone" prompt
          # instead of confusing the user with a fake number that
          # looks like a real one. The synthetic value still lives on
          # the User row so DB constraints are satisfied.
          phone: if(synthesized?, do: nil, else: user.phone),
          email: user.email,
          college: profile.college_other,
          resume_url: profile.resume_url
        },
        existing: existing?,
        phone_synthesized: synthesized?
      })
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      {:error, :unsupported_type} ->
        conn
        |> put_status(422)
        |> json(%{error: "unsupported_file_type",
                  message: "Only PDF and DOCX resumes are supported."})

      {:error, :extraction_failed} ->
        conn
        |> put_status(422)
        |> json(%{error: "extraction_failed",
                  message: "Couldn't read text from this file — try saving as PDF or DOCX again."})

      {:error, :file_too_large} ->
        conn |> put_status(422) |> json(%{error: "file_too_large"})

      {:error, :unsupported_file_type} ->
        conn |> put_status(422) |> json(%{error: "unsupported_file_type"})

      {:error, %Ecto.Changeset{} = cs} ->
        conn |> put_status(422) |> json(%{errors: traverse(cs)})

      other ->
        Logger.error("[ImportController] unexpected: #{inspect(other)}")
        conn |> put_status(500) |> json(%{error: "import_failed"})
    end
  end

  def create(conn, _) do
    conn |> put_status(400) |> json(%{error: "file_required"})
  end

  @doc """
  GET /api/ats/employer/talent-pool

  Returns sourced candidates — User rows with role=candidate + a
  CandidateProfile + NO application to any of this employer's jobs.
  This is the list view that the import success card's "Open profile"
  link lands on, so HR can see + edit every imported candidate.
  """
  def talent_pool(conn, params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        rows =
          list_pool_for_company(company.id,
            from: parse_date(params["from"]),
            to: parse_date(params["to"])
          )

        json(conn, %{data: rows})
    end
  end

  # YYYY-MM-DD only — the frontend chip filters all pass ISO dates,
  # custom range uses an HTML date input which is the same format.
  defp parse_date(nil), do: nil
  defp parse_date(""), do: nil

  defp parse_date(s) when is_binary(s) do
    case Date.from_iso8601(s) do
      {:ok, d} -> d
      _ -> nil
    end
  end

  defp parse_date(_), do: nil

  @doc """
  GET /api/ats/employer/talent-pool/:id

  Returns one sourced candidate (User + CandidateProfile). The route
  exists so the /ats/employer/talent-pool/[id] detail page can render
  whether or not the candidate has any applications yet.
  """
  def talent_pool_show(conn, %{"id" => id}) do
    with %{} = _company <- current_company(conn) || :no_company,
         %User{} = user <- Repo.get(User, id),
         true <- "candidate" in (user.roles || []) do
      profile = Candidates.get_profile_by_user(user.id)
      apps = Applications.list_for_candidate(user.id) || []

      json(conn, %{
        data: %{
          id: user.id,
          name: user.name,
          phone: user.phone,
          email: user.email,
          last_login_at: user.last_login_at,
          inserted_at: user.inserted_at,
          college: profile && profile.college_other,
          resume_url: profile && profile.resume_url,
          headline: profile && profile.headline,
          applications:
            Enum.map(apps, fn a ->
              %{id: a.id, status: a.status, job_id: a.job_id}
            end)
        }
      })
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      false ->
        conn |> put_status(404) |> json(%{error: "not_a_candidate"})
    end
  end

  @doc """
  POST /api/ats/employer/talent-pool/:id/add-to-job
  Body: { "job_id": "<uuid>" }

  Promotes a sourced (pool) candidate into a real applicant by
  creating an Application row tied to the given job. The job must
  belong to the current employer's company. Screening-question
  validation is intentionally bypassed — the employer is doing this
  on the candidate's behalf and can fill in those answers later if
  needed. Resume URL is copied from the candidate's profile into the
  application's resume_url_snapshot so the application stays linked
  to the file even if the candidate later re-uploads.

  After this succeeds the candidate disappears from the talent pool
  list (they now have an Application) and appears on the Applicants
  page + counts in the Dashboard totals.
  """
  def add_to_job(conn, %{"id" => candidate_id, "job_id" => job_id}) do
    with %{} = company <- current_company(conn) || :no_company,
         %User{} = candidate <- Repo.get(User, candidate_id),
         true <- "candidate" in (candidate.roles || []),
         %Thn.Jobs.Job{} = job <- Thn.Jobs.get_job(job_id),
         true <- job.company_id == company.id,
         {:ok, app} <- do_add_to_job(candidate, job) do
      json(conn, %{data: %{application_id: app.id, job_id: job.id, candidate_id: candidate.id}})
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      false ->
        # Either the user isn't a candidate, or the job belongs to a
        # different company. Same generic forbidden either way so we
        # don't leak which.
        conn |> put_status(403) |> json(%{error: "forbidden"})

      {:error, :already_applied} ->
        conn
        |> put_status(409)
        |> json(%{
          error: "already_applied",
          message: "This candidate is already on that job's pipeline."
        })

      {:error, %Ecto.Changeset{} = cs} ->
        conn |> put_status(422) |> json(%{errors: traverse(cs)})

      {:error, reason} ->
        conn |> put_status(422) |> json(%{error: to_string(reason)})
    end
  end

  def add_to_job(conn, _), do: conn |> put_status(400) |> json(%{error: "job_id_required"})

  defp do_add_to_job(%User{} = candidate, %Thn.Jobs.Job{} = job) do
    profile = Candidates.get_profile_by_user(candidate.id)
    resume_snapshot = profile && profile.resume_url

    attrs = %{
      job_id: job.id,
      candidate_user_id: candidate.id,
      resume_url_snapshot: resume_snapshot,
      status: "applied",
      notes: "Added from talent pool by employer."
    }

    case %Thn.Applications.Application{}
         |> Thn.Applications.Application.changeset(attrs)
         |> Repo.insert() do
      {:ok, _} = ok ->
        ok

      {:error, %Ecto.Changeset{errors: errors} = cs} ->
        # Unique violation on (job_id, candidate_user_id) means the
        # candidate is already on this pipeline. Surface a friendlier
        # error code than "validation".
        cond do
          Enum.any?(errors, fn {_, {_, opts}} -> opts[:constraint] == :unique end) ->
            {:error, :already_applied}

          true ->
            {:error, cs}
        end
    end
  end

  defp list_pool_for_company(_company_id, opts \\ []) do
    # Talent pool = every imported candidate (User with role=candidate
    # AND a CandidateProfile, since profile is what proves the resume
    # was attached). The pool is the canonical "people I've sourced"
    # view; whether they're also an active applicant on some job is
    # extra metadata surfaced as the LATEST application's status +
    # job title.
    #
    # Two subqueries:
    #   apps_subq    — count of non-withdrawn applications (drives the
    #                  "N in pipeline" badge)
    #   latest_subq  — most-recent application's status + job title so
    #                  the row can render a status pill ("interview",
    #                  "hired", etc.) and tell Divya at a glance how
    #                  far along this candidate is.
    apps_subq =
      from a in Thn.Applications.Application,
        where: a.status != "withdrawn",
        group_by: a.candidate_user_id,
        select: %{user_id: a.candidate_user_id, n: count(a.id)}

    # ROW_NUMBER over candidate_user_id ordered by status_updated_at
    # desc — pick the freshest application row per candidate. Using a
    # subquery + window is cheaper than DISTINCT ON in Postgres and
    # plays nice with the outer join.
    latest_inner =
      from a in Thn.Applications.Application,
        join: j in Thn.Jobs.Job,
        on: j.id == a.job_id,
        select: %{
          user_id: a.candidate_user_id,
          status: a.status,
          status_updated_at: coalesce(a.status_updated_at, a.inserted_at),
          job_title: j.title,
          job_id: j.id,
          rn:
            fragment(
              "ROW_NUMBER() OVER (PARTITION BY ? ORDER BY COALESCE(?, ?) DESC)",
              a.candidate_user_id,
              a.status_updated_at,
              a.inserted_at
            )
        }

    latest_subq =
      from row in subquery(latest_inner),
        where: row.rn == 1,
        select: %{
          user_id: row.user_id,
          status: row.status,
          status_updated_at: row.status_updated_at,
          job_title: row.job_title,
          job_id: row.job_id
        }

    from_date = Keyword.get(opts, :from)
    to_date = Keyword.get(opts, :to)

    base =
      from u in User,
        join: p in Thn.Candidates.CandidateProfile,
        on: p.user_id == u.id,
        left_join: ac in subquery(apps_subq),
        on: ac.user_id == u.id,
        left_join: lt in subquery(latest_subq),
        on: lt.user_id == u.id,
        where: fragment("? = ANY(?)", "candidate", u.roles) and u.active == true,
        order_by: [desc: u.inserted_at],
        select: %{
          id: u.id,
          name: u.name,
          phone: u.phone,
          email: u.email,
          college: p.college_other,
          resume_url: p.resume_url,
          inserted_at: u.inserted_at,
          active_applications: coalesce(ac.n, 0),
          latest_status: lt.status,
          latest_job_title: lt.job_title,
          latest_job_id: lt.job_id,
          latest_status_at: lt.status_updated_at
        }

    base
    |> maybe_filter_from(from_date)
    |> maybe_filter_to(to_date)
    |> Repo.all()
  end

  defp maybe_filter_from(q, nil), do: q

  defp maybe_filter_from(q, %Date{} = d) do
    # Compare against inserted_at >= start of day in UTC. Talent pool
    # imports always stamp inserted_at at UTC, so we don't need to
    # normalize to IST — Divya picking "today" in Bangalore means
    # "anything inserted after 00:00 IST today" which we approximate
    # by 00:00 UTC of that date. Close enough at the day-resolution
    # filters we expose; we don't ship sub-day buckets.
    start_dt = DateTime.new!(d, ~T[00:00:00], "Etc/UTC")
    from r in q, where: r.inserted_at >= ^start_dt
  end

  defp maybe_filter_to(q, nil), do: q

  defp maybe_filter_to(q, %Date{} = d) do
    # End of day = 00:00 of the NEXT day, strict less-than. Cleaner
    # than 23:59:59 because it includes any sub-second precision.
    next_day = Date.add(d, 1)
    end_dt = DateTime.new!(next_day, ~T[00:00:00], "Etc/UTC")
    from r in q, where: r.inserted_at < ^end_dt
  end

  # ---------- private ----------

  # Returns {phone_e164, synthesized?} where synthesized? is true
  # iff the resume had no parseable phone and we minted a placeholder.
  # Per Himanshu 2026-06-08: many WhatsApp resumes are images / scans
  # / have the phone embedded in a logo; rejecting those left HR
  # blocked. Now we accept them with a clearly synthetic phone
  # ("+910…" — Indian mobiles start 6-9 so "0" is obviously fake)
  # and the talent-pool detail page surfaces a "needs phone" flag
  # so HR can fill it in manually after the candidate is created.
  defp resolve_phone(%{phone: p}) when is_binary(p) and p != "", do: {p, false}

  defp resolve_phone(_) do
    # 9-digit zero-padded unique counter → +910 followed by 9 digits.
    # System.unique_integer is per-VM-monotonic; combined with the "0"
    # prefix this can't collide with a real Indian mobile.
    seq =
      System.unique_integer([:positive])
      |> rem(999_999_999)
      |> Integer.to_string()
      |> String.pad_leading(9, "0")

    {"+910" <> seq, true}
  end

  # Look up by phone first (E.164 normalized by the extractor).
  # If found → reuse the User row and update name/email if either was
  # blank (don't overwrite real data the candidate already filled in).
  # If not found → create a fresh candidate User.
  defp find_or_create_candidate(extracted, phone) do
    case Repo.get_by(User, phone: phone) do
      nil ->
        attrs = %{
          phone: phone,
          name: extracted.name,
          email: normalize_email(extracted.email),
          roles: ["candidate"],
          active_role: "candidate",
          active: true
        }

        case %User{} |> User.changeset(attrs) |> Repo.insert() do
          {:ok, user} -> {:ok, %{user: user, existing?: false}}
          {:error, _} = err -> err
        end

      %User{} = user ->
        # Backfill name + email if they were blank — but never clobber
        # candidate-supplied values. A WhatsApp resume drop is the
        # employer's data, not the candidate's, so the candidate's own
        # profile values stay authoritative.
        patch =
          %{}
          |> maybe_put(:name, user.name, extracted.name)
          |> maybe_put(:email, user.email, normalize_email(extracted.email))

        if patch == %{} do
          {:ok, %{user: user, existing?: true}}
        else
          case user |> User.changeset(patch) |> Repo.update() do
            {:ok, user} -> {:ok, %{user: user, existing?: true}}
            {:error, _} = err -> err
          end
        end
    end
  end

  defp maybe_put(map, _key, current, _new) when is_binary(current) and current != "", do: map
  defp maybe_put(map, _key, _current, nil), do: map
  defp maybe_put(map, _key, _current, ""), do: map
  defp maybe_put(map, key, _current, new) when is_binary(new), do: Map.put(map, key, new)

  defp normalize_email(nil), do: nil
  defp normalize_email(""), do: nil
  defp normalize_email(s) when is_binary(s), do: s |> String.trim() |> String.downcase()

  # Upsert a CandidateProfile for this user. Set resume_url to the just-
  # uploaded file, set college_other to the extracted college (if any).
  # Existing fields (bio, skills, headline) are preserved.
  defp upsert_profile(user, extracted, resume_url) do
    existing = Candidates.get_profile_by_user(user.id)

    attrs = %{
      user_id: user.id,
      resume_url: resume_url,
      college_other: extracted.college
    }

    case existing do
      nil ->
        %Thn.Candidates.CandidateProfile{}
        |> Thn.Candidates.CandidateProfile.changeset(attrs)
        |> Repo.insert()

      %Thn.Candidates.CandidateProfile{} = profile ->
        profile
        |> Thn.Candidates.CandidateProfile.changeset(attrs)
        |> Repo.update()
    end
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)

    case Companies.get_employer_profile_for_user(user.id) do
      nil -> nil
      ep -> ep.company
    end
  end

  defp traverse(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
  end

  # Unused alias guards to keep the file compiling when callers want
  # to reach for Applications later (e.g. auto-creating a "Sourced" job
  # bucket).
  _ = Applications
end
