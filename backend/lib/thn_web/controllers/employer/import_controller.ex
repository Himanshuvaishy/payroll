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
  alias Thn.Applications.{ResumeExtractor, SpreadsheetExtractor}

  require Logger
  import Ecto.Query

  # File extensions handled as bulk spreadsheets (one candidate per
  # row). Anything else falls through to the single-resume path.
  @spreadsheet_exts ~w(.xlsx .xls .ods .csv)

  def create(conn, %{"file" => %Plug.Upload{filename: filename} = upload} = params) do
    ext = filename |> Path.extname() |> String.downcase()
    # Optional job target — when HR picks a role on the import page, the
    # imported candidates are added to that job's pipeline immediately
    # (status "applied") instead of just sitting in the talent pool.
    # "" / nil = talent pool only; "other" = the catch-all bucket;
    # otherwise a job UUID. Himanshu 2026-06-13.
    job_id = params["job_id"]

    if ext in @spreadsheet_exts do
      create_from_spreadsheet(conn, upload, job_id)
    else
      create_from_resume(conn, upload, job_id)
    end
  end

  defp create_from_resume(conn, %Plug.Upload{} = upload, job_id) do
    with %{} = company <- current_company(conn) || :no_company,
         {:ok, extracted} <- ResumeExtractor.extract(upload),
         :ok <- guard_empty_extraction(extracted),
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
        phone_synthesized: synthesized?,
        # nil when no job picked; otherwise {job_title, already?} so the
        # UI can show "→ added to <role>" right on the import row.
        application: maybe_add_to_job(company, user, job_id)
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

      {:error, :no_data_extracted} ->
        conn
        |> put_status(422)
        |> json(%{error: "no_data_extracted",
                  message:
                    "We couldn't find a name, phone, or email in this resume. " <>
                      "It may be an image-only / scanned file. " <>
                      "Open it, retype the candidate's details, and save as a real DOCX or PDF before re-uploading."})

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
  POST /api/ats/employer/applicants/manual
  Body: %{
    "name"    => required,
    "phone"   => required (Indian mobile, any common format),
    "email"   => optional,
    "college" => optional,
    "job_id"  => optional — UUID of one of this company's jobs, or the
                 literal "other" for the catch-all "Other (Decide
                 later)" bucket. Omit/blank → talent pool only.
  }

  Manual no-resume entry. Walk-ins and WhatsApp-text candidates often
  have no resume file to import — this creates the same candidate
  User + CandidateProfile the resume path does (reusing
  find_or_create_candidate, so phone-match merging applies), and when
  job_id is given immediately creates the Application row via
  do_add_to_job so the candidate shows up on Pipeline without the
  separate talent-pool → add-to-job hop. Himanshu 2026-06-12.
  """
  def manual_add(conn, params) do
    name = trim_or_nil(params["name"])

    with %{} = company <- current_company(conn) || :no_company,
         {:ok, _} <- (if name, do: {:ok, name}, else: {:error, :name_required}),
         {:ok, phone} <- normalize_manual_phone(params["phone"]),
         extracted = %{
           name: name,
           phone: phone,
           email: trim_or_nil(params["email"]),
           college: trim_or_nil(params["college"])
         },
         {:ok, %{user: user, existing?: existing?}} <-
           find_or_create_candidate(extracted, phone),
         {:ok, profile} <- upsert_manual_profile(user, extracted.college) do
      candidate = %{
        id: user.id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        college: profile.college_other,
        resume_url: profile.resume_url
      }

      case resolve_target_job(company, params["job_id"]) do
        :none ->
          json(conn, %{data: %{candidate: candidate, existing: existing?, application: nil}})

        {:ok, %Thn.Jobs.Job{} = job} ->
          case do_add_to_job(user, job) do
            {:ok, app} ->
              json(conn, %{
                data: %{
                  candidate: candidate,
                  existing: existing?,
                  application: %{id: app.id, job_id: job.id, job_title: job.title}
                }
              })

            {:error, :already_applied} ->
              conn
              |> put_status(409)
              |> json(%{
                error: "already_applied",
                message:
                  "#{user.name || "This candidate"} is already on that job's pipeline. " <>
                    "Their details were still saved/updated."
              })

            {:error, %Ecto.Changeset{} = cs} ->
              conn |> put_status(422) |> json(%{errors: traverse(cs)})
          end

        {:error, :job_not_found} ->
          conn |> put_status(404) |> json(%{error: "job_not_found"})

        {:error, :forbidden} ->
          conn |> put_status(403) |> json(%{error: "forbidden"})

        {:error, %Ecto.Changeset{} = cs} ->
          conn |> put_status(422) |> json(%{errors: traverse(cs)})
      end
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      {:error, :name_required} ->
        conn
        |> put_status(422)
        |> json(%{error: "name_required", message: "Please enter the candidate's name."})

      {:error, :invalid_phone} ->
        conn
        |> put_status(422)
        |> json(%{
          error: "invalid_phone",
          message: "Enter a valid Indian mobile number (10 digits starting 6-9)."
        })

      {:error, %Ecto.Changeset{} = cs} ->
        conn |> put_status(422) |> json(%{errors: traverse(cs)})

      other ->
        Logger.error("[ImportController.manual_add] unexpected: #{inspect(other)}")
        conn |> put_status(500) |> json(%{error: "manual_add_failed"})
    end
  end

  defp trim_or_nil(nil), do: nil

  defp trim_or_nil(s) when is_binary(s) do
    case String.trim(s) do
      "" -> nil
      t -> t
    end
  end

  defp trim_or_nil(_), do: nil

  # Manual entry accepts whatever format HR types — "98765 43210",
  # "+91-9876543210", "09876543210" — and normalizes to the +91
  # E.164 the rest of the system keys on.
  defp normalize_manual_phone(raw) when is_binary(raw) do
    digits = String.replace(raw, ~r/\D/, "")

    cond do
      # Blank phone allowed for manual no-resume adds (walk-ins): mint a
      # synthetic +910... placeholder (same as the resume path) so DB
      # constraints hold; talent-pool detail flags it as needs-phone.
      digits == "" -> {:ok, elem(resolve_phone(%{phone: nil}), 0)}
      String.match?(digits, ~r/^[6-9]\d{9}$/) -> {:ok, "+91" <> digits}
      String.match?(digits, ~r/^91[6-9]\d{9}$/) -> {:ok, "+" <> digits}
      String.match?(digits, ~r/^0[6-9]\d{9}$/) -> {:ok, "+91" <> String.slice(digits, 1, 10)}
      true -> {:error, :invalid_phone}
    end
  end

  defp normalize_manual_phone(_), do: {:ok, elem(resolve_phone(%{phone: nil}), 0)}

  # Profile upsert for manual entries: no resume file, so preserve any
  # resume_url already on the profile (the person may have been resume-
  # imported earlier); only set college when HR typed one.
  defp upsert_manual_profile(user, college) do
    existing = Candidates.get_profile_by_user(user.id)

    attrs = %{
      user_id: user.id,
      college_other: college || (existing && existing.college_other),
      resume_url: existing && existing.resume_url
    }

    upsert_profile_attrs(existing, attrs)
  end

  # nil/"" → talent pool only; "other" → lazy catch-all bucket;
  # anything else must be a job belonging to this company.
  defp resolve_target_job(_company, nil), do: :none
  defp resolve_target_job(_company, ""), do: :none
  defp resolve_target_job(company, "other"), do: ensure_other_job(company.id)

  defp resolve_target_job(company, job_id) when is_binary(job_id) do
    case Thn.Jobs.get_job(job_id) do
      %Thn.Jobs.Job{} = job ->
        if job.company_id == company.id, do: {:ok, job}, else: {:error, :forbidden}

      _ ->
        {:error, :job_not_found}
    end
  end

  defp resolve_target_job(_company, _), do: {:error, :job_not_found}

  # Resolve job_id and, when it's a real job, create the application for
  # `user`. Returns a small map the import JSON surfaces, or nil for the
  # talent-pool-only case. NEVER raises — a failed add (already-applied,
  # changeset error, bad job_id) degrades to a flag/nil so the import
  # itself still succeeds (the candidate + resume are saved regardless).
  defp maybe_add_to_job(company, user, job_id) do
    case resolve_target_job(company, job_id) do
      {:ok, %Thn.Jobs.Job{} = job} ->
        case do_add_to_job(user, job) do
          {:ok, app} -> %{id: app.id, job_id: job.id, job_title: job.title, already: false}
          {:error, :already_applied} -> %{job_id: job.id, job_title: job.title, already: true}
          _ -> %{job_id: job.id, job_title: job.title, error: true}
        end

      # :none (talent pool only) or {:error, _} (bad/forbidden job_id) —
      # import the candidate without an application.
      _ ->
        nil
    end
  end

  # ---------- Spreadsheet bulk import (XLSX / CSV / ODS) ----------

  # Each row in the sheet becomes one candidate. Skips rows with no
  # name/phone/email (footer rows, totals, blanks). Per-row failures
  # don't abort the whole upload — we return a summary + per-row
  # detail so HR can see which rows imported, which were merged onto
  # existing candidates, and which were skipped/failed and why.
  defp create_from_spreadsheet(conn, %Plug.Upload{} = upload, job_id) do
    case current_company(conn) do
      nil ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      company ->
        # Resolve the target job ONCE (not per row). nil = talent-pool
        # only / bad job_id → rows import without an application.
        target_job =
          case resolve_target_job(company, job_id) do
            {:ok, %Thn.Jobs.Job{} = job} -> job
            _ -> nil
          end

        case SpreadsheetExtractor.extract(upload) do
          {:ok, rows} ->
            results = Enum.map(rows, &import_spreadsheet_row(&1, target_job))

            summary = %{
              total: length(results),
              added: Enum.count(results, &(&1.outcome == "added")),
              merged: Enum.count(results, &(&1.outcome == "merged")),
              skipped: Enum.count(results, &(&1.outcome == "skipped")),
              failed: Enum.count(results, &(&1.outcome == "failed"))
            }

            json(conn, %{
              kind: "spreadsheet",
              summary: summary,
              candidates: results,
              job_title: target_job && target_job.title
            })

          {:error, :no_rows} ->
            conn
            |> put_status(422)
            |> json(%{
              error: "no_rows",
              message:
                "We couldn't find any candidate rows. Make sure the sheet has a header row " <>
                  "(Name / Phone / Email columns) and at least one data row beneath it."
            })

          {:error, :unsupported_type} ->
            conn
            |> put_status(422)
            |> json(%{
              error: "unsupported_file_type",
              message: "Only XLSX, XLS, ODS, and CSV spreadsheets are supported."
            })

          {:error, :extraction_failed} ->
            conn
            |> put_status(422)
            |> json(%{
              error: "extraction_failed",
              message:
                "Couldn't read this spreadsheet. Try exporting from Google Sheets " <>
                  "as XLSX or CSV again, then re-upload."
            })
        end
    end
  end

  # Per-row import: requires phone (the join key). Skips rows without
  # one. Reuses find_or_create_candidate so the same "match-by-phone +
  # backfill name/email + reactivate inactive" logic that the resume
  # path uses applies here too.
  defp import_spreadsheet_row(%{phone: nil} = row, _target_job) do
    %{
      row: row.row,
      name: row.name,
      phone: nil,
      email: row.email,
      outcome: "skipped",
      reason: "missing or invalid phone"
    }
  end

  defp import_spreadsheet_row(row, target_job) do
    extracted = %{
      name: row.name,
      phone: row.phone,
      email: row.email,
      college: row.college
    }

    case find_or_create_candidate(extracted, row.phone) do
      {:ok, %{user: user, existing?: existing?}} ->
        # Upsert profile so the college (and any other future row-level
        # data) lands on the candidate's profile. Spreadsheet rows have
        # no attached resume — resume_url stays nil unless the
        # candidate was previously imported with one.
        existing_profile = Thn.Candidates.get_profile_by_user(user.id)

        profile_attrs = %{
          user_id: user.id,
          college_other: row.college,
          headline: row.headline,
          resume_url: existing_profile && existing_profile.resume_url
        }

        case upsert_profile_attrs(existing_profile, profile_attrs) do
          {:ok, _profile} ->
            # If a role was chosen, add this candidate to its pipeline.
            # Already-applied / errors don't fail the row — the candidate
            # still imported successfully.
            added_to_job? =
              case target_job do
                %Thn.Jobs.Job{} = job ->
                  match?({:ok, _}, do_add_to_job(user, job))

                _ ->
                  false
              end

            %{
              row: row.row,
              id: user.id,
              name: user.name,
              phone: user.phone,
              email: user.email,
              outcome: if(existing?, do: "merged", else: "added"),
              added_to_job: added_to_job?
            }

          {:error, %Ecto.Changeset{} = cs} ->
            %{
              row: row.row,
              name: row.name,
              phone: row.phone,
              outcome: "failed",
              reason: "profile error: #{inspect(traverse(cs))}"
            }
        end

      {:error, %Ecto.Changeset{} = cs} ->
        %{
          row: row.row,
          name: row.name,
          phone: row.phone,
          outcome: "failed",
          reason: inspect(traverse(cs))
        }

      _ ->
        %{
          row: row.row,
          name: row.name,
          phone: row.phone,
          outcome: "failed",
          reason: "could not create candidate"
        }
    end
  end

  # Variant of the existing upsert_profile/3 that accepts a pre-built
  # attrs map (since spreadsheet imports don't have a resume_url to
  # thread in — we want to preserve whatever the candidate's existing
  # profile already has).
  defp upsert_profile_attrs(nil, attrs) do
    %Thn.Candidates.CandidateProfile{}
    |> Thn.Candidates.CandidateProfile.changeset(attrs)
    |> Repo.insert()
  end

  defp upsert_profile_attrs(%Thn.Candidates.CandidateProfile{} = profile, attrs) do
    profile
    |> Thn.Candidates.CandidateProfile.changeset(attrs)
    |> Repo.update()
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

  # ---------------------------------------------------------------
  # POST /api/ats/employer/talent-pool/:id/add-to-other
  #
  # Adds the candidate to an auto-managed "Other (Decide later)"
  # catch-all job per company. Useful when HR wants to source the
  # candidate but hasn't decided which specific role yet — the row
  # still shows up in Pipeline + Applicants so it doesn't get
  # forgotten in the talent pool. Divya 2026-06-10.
  #
  # The Other job is created lazily on first use (one per company,
  # status="draft" so it doesn't appear on the public job board) and
  # reused thereafter. Title matches are scoped by company_id, so
  # different companies get their own Other bucket.
  # ---------------------------------------------------------------
  @other_job_title "Other (Decide later)"

  def add_to_other(conn, %{"id" => candidate_id}) do
    with %{} = company <- current_company(conn) || :no_company,
         %User{} = candidate <- Repo.get(User, candidate_id),
         true <- "candidate" in (candidate.roles || []),
         {:ok, job} <- ensure_other_job(company.id),
         {:ok, app} <- do_add_to_job(candidate, job) do
      json(conn, %{
        data: %{application_id: app.id, job_id: job.id, candidate_id: candidate.id}
      })
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      nil ->
        conn |> put_status(404) |> json(%{error: "candidate_not_found"})

      false ->
        conn |> put_status(422) |> json(%{error: "not_a_candidate"})

      {:error, :already_applied} ->
        conn
        |> put_status(409)
        |> json(%{
          error: "already_applied",
          message: "This candidate is already on the Other bucket pipeline."
        })

      {:error, %Ecto.Changeset{} = cs} ->
        conn |> put_status(422) |> json(%{errors: traverse(cs)})

      {:error, reason} ->
        conn |> put_status(422) |> json(%{error: to_string(reason)})
    end
  end

  defp ensure_other_job(company_id) do
    case Repo.get_by(Thn.Jobs.Job, company_id: company_id, title: @other_job_title) do
      %Thn.Jobs.Job{} = job ->
        {:ok, job}

      nil ->
        Thn.Jobs.create_job(%{
          "company_id" => company_id,
          "title" => @other_job_title,
          "status" => "draft",
          "description" =>
            "Catch-all bucket for candidates whose specific role hasn't been decided yet. " <>
              "HR can re-assign each candidate to a real job from the Pipeline once the role is clear. " <>
              "Stays as a draft so it doesn't surface on the public job board."
        })
    end
  end

  # Statuses considered "closed" / terminal — having one of these
  # in your past doesn't block you from re-applying. Manager (Divya)
  # 2026-06-10: "Once marked no show trail, the candidate can apply
  # again but the admin should know his history."
  @closed_statuses ~w(no_show_for_trial no_show rejected rejected_post_trial withdrawn)

  defp do_add_to_job(%User{} = candidate, %Thn.Jobs.Job{} = job) do
    cond do
      has_open_application?(candidate.id, job.id) ->
        # There's an active application for this pair already — adding
        # another would create a real duplicate. Block. Closed apps
        # (no-show, rejected, withdrawn) don't trip this — the
        # candidate is "free" to apply again.
        {:error, :already_applied}

      true ->
        profile = Candidates.get_profile_by_user(candidate.id)
        resume_snapshot = profile && profile.resume_url

        # If we got here, any prior applications for this (candidate,
        # job) pair are in @closed_statuses. Surface that in the notes
        # so HR opening the fresh application sees the context without
        # clicking through history. The ⚠ Prior no-show chip on
        # Pipeline + Applicants does the at-a-glance signaling.
        prior_count = count_prior_apps(candidate.id, job.id)

        notes =
          if prior_count > 0 do
            "Re-added from talent pool (#{prior_count} prior application#{if prior_count > 1, do: "s"} for this job)."
          else
            "Added from talent pool by employer."
          end

        attrs = %{
          job_id: job.id,
          candidate_user_id: candidate.id,
          resume_url_snapshot: resume_snapshot,
          status: "applied",
          notes: notes
        }

        case %Thn.Applications.Application{}
             |> Thn.Applications.Application.changeset(attrs)
             |> Repo.insert() do
          {:ok, _} = ok -> ok
          {:error, _} = err -> err
        end
    end
  end

  defp has_open_application?(candidate_id, job_id) do
    import Ecto.Query

    from(a in Thn.Applications.Application,
      where:
        a.candidate_user_id == ^candidate_id and
          a.job_id == ^job_id and
          a.status not in ^@closed_statuses,
      limit: 1
    )
    |> Repo.exists?()
  end

  defp count_prior_apps(candidate_id, job_id) do
    import Ecto.Query

    from(a in Thn.Applications.Application,
      where: a.candidate_user_id == ^candidate_id and a.job_id == ^job_id,
      select: count(a.id)
    )
    |> Repo.one()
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

  # Reject imports where NONE of (name / phone / email) extracted —
  # we'd otherwise create a phantom "(no name)" candidate with a
  # synthetic phone that pollutes the talent pool with rows the
  # employer can do nothing with. Repro: Nisha Hussain DOCX
  # 2026-06-08 — heavily-templated header that early extractor
  # couldn't parse landed as "(no name) +910000001554" in the pool.
  # Now we 422 with a clear "image-only resume?" message so HR
  # knows to retype + re-upload.
  defp guard_empty_extraction(%{name: nil, phone: nil, email: nil}),
    do: {:error, :no_data_extracted}

  defp guard_empty_extraction(_), do: :ok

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

  # Look up by phone first (E.164 normalized by the extractor), then
  # fall back to email. The email fallback matters when a previous
  # import extracted a WRONG phone (Harshit Kansal 2026-06-10: OCR
  # fabricated +919196759101; the corrected re-import extracts
  # +919675911111, phone lookup misses, and without this fallback the
  # create hits the email unique constraint → 422). Matching by email
  # reuses the row AND corrects the stored phone via the overwrite
  # patch below. If neither matches → create a fresh candidate User.
  defp find_or_create_candidate(extracted, phone) do
    email = normalize_email(extracted.email)

    found =
      Repo.get_by(User, phone: phone) ||
        (email && Repo.get_by(User, email: email))

    case found do
      nil ->
        attrs = %{
          phone: phone,
          name: extracted.name,
          email: email,
          roles: ["candidate"],
          active_role: "candidate",
          active: true
        }

        case %User{} |> User.changeset(attrs) |> Repo.insert() do
          {:ok, user} -> {:ok, %{user: user, existing?: false}}
          {:error, _} = err -> err
        end

      %User{} = user ->
        # Re-import policy (Divya 2026-06-10): when the new extraction
        # provides a non-null value, OVERWRITE the existing User field.
        #
        # Background: the old policy was "fill blanks only, never clobber
        # candidate-supplied". But candidates don't actually sign up to
        # the ATS — employers do. The only thing in user.name today is
        # either the auto-extracted value from a PREVIOUS import or an
        # HR manual edit. Re-importing a resume is an EXPLICIT signal
        # that HR wants the new extraction's data — used today to verify
        # the upgraded Gemini extractor by deleting + re-importing the
        # candidate. The old "never clobber" rule made that verification
        # impossible (stale wrong name persisted forever).
        #
        # If HR manually corrects something via the ATS Edit form AFTER
        # an import, that correction stays — until the next re-import,
        # which by definition supersedes it.
        patch =
          %{}
          |> overwrite_if_present(:name, extracted.name)
          |> overwrite_if_present(:email, email)
          # Correct the stored phone too — but only with a REAL
          # extracted mobile, never a synthesized "+910…" placeholder
          # (those exist only to satisfy the not-null constraint when
          # the resume had no phone).
          |> then(fn p ->
            if String.match?(phone, ~r/^\+91[6-9]\d{9}$/),
              do: Map.put(p, :phone, phone),
              else: p
          end)

        # Re-importing a resume for an inactive candidate should bring
        # them back into the pool — the employer just received their
        # resume again over WhatsApp, that's the strongest possible
        # signal they're back in scope. Without this, the candidate
        # disappears from the talent pool list even though the import
        # succeeded. Repro: Sneha Kashyap 2026-06-08 — her thn_user
        # row had active=false (left over from earlier soft-delete),
        # her re-imported resume never showed up in /talent-pool.
        patch = if user.active, do: patch, else: Map.put(patch, :active, true)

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

  # Re-import variant: overwrite the field whenever the new extraction
  # gave us a non-null value. Used by find_or_create_candidate/2 to fix
  # stale name/email left over from earlier bad regex extractions.
  # Divya 2026-06-10.
  defp overwrite_if_present(map, _key, nil), do: map
  defp overwrite_if_present(map, _key, ""), do: map
  defp overwrite_if_present(map, key, new) when is_binary(new), do: Map.put(map, key, new)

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
