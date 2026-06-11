defmodule ThnWeb.PublicApplyController do
  @moduledoc """
  Anonymous job application — no account, no OTP, no candidate role.

  Himanshu 2026-06-11: "when I share public link they can apply using
  that link whether they have candidate role or not — they simply fill
  name, phone, email and upload resume so that it shows on Applicants."

  POST /jobs/:slug/apply-public  (multipart)
    name          — required
    phone         — required, Indian mobile (+91 normalized here)
    email         — optional
    cover_letter  — optional
    resume        — required file (pdf/doc/docx, ≤5MB via Thn.Uploads)

  Behaviour mirrors the employer-side talent-pool add:
    * find-or-create the candidate User (match by phone, then email —
      same identity logic as resume import; appends the "candidate"
      role to existing users so dual-role employers can test-apply)
    * resume saved + stamped on the CandidateProfile
    * Application created with status="applied" → appears on the
      employer's Applicants + Pipeline immediately
    * an OPEN application for the same job blocks a duplicate (422
      already_applied); closed ones (rejected/no-show/withdrawn)
      don't — same re-apply rule as everywhere else.

  Route sits in the public scope behind the apply_started rate limit
  (10/5min/IP) so a bot can't flood the pipeline.
  """
  use Phoenix.Controller, formats: [:json]

  require Logger

  import Ecto.Query

  alias Payroll.Repo
  alias Thn.Accounts.User
  alias Thn.Applications.Application, as: App
  alias Thn.Candidates

  @closed_statuses ~w(no_show_for_trial no_show rejected rejected_post_trial withdrawn)

  @doc """
  POST /resume-extract — anonymous helper for the public apply form:
  candidate picks their resume FIRST, we run the same AI extraction the
  employer import uses (Claude → Gemini → regex, OCR rescue included)
  and return {name, phone, email} so the form auto-fills. No DB writes,
  no candidate created — pure function. Same IP rate limit as apply.
  Himanshu 2026-06-11.
  """
  def extract(conn, %{"resume" => %Plug.Upload{} = upload}) do
    case Thn.Applications.ResumeExtractor.extract(upload) do
      {:ok, fields} ->
        json(conn, %{
          data: %{
            name: fields.name,
            # Strip the +91 for the form's 10-digit input. nil stays nil.
            phone: fields.phone && String.replace_prefix(fields.phone, "+91", ""),
            email: fields.email
          }
        })

      {:error, reason} ->
        # Soft failure — the form just doesn't autofill.
        conn |> put_status(422) |> json(%{error: to_string(reason)})
    end
  end

  def extract(conn, _params) do
    conn |> put_status(422) |> json(%{error: "resume_required"})
  end

  def create(conn, %{"slug" => slug} = params) do
    name = (params["name"] || "") |> String.trim()
    phone = normalize_phone(params["phone"])
    email = normalize_email(params["email"])
    cover = (params["cover_letter"] || "") |> String.trim()
    resume = params["resume"]

    cond do
      name == "" ->
        conn |> put_status(422) |> json(%{error: "name_required"})

      is_nil(phone) ->
        conn |> put_status(422) |> json(%{error: "invalid_phone"})

      not match?(%Plug.Upload{}, resume) ->
        conn |> put_status(422) |> json(%{error: "resume_required"})

      true ->
        case Thn.Jobs.get_job_by_slug(slug) do
          nil ->
            conn |> put_status(404) |> json(%{error: "job_not_found"})

          job ->
            do_apply(conn, job, %{
              name: name,
              phone: phone,
              email: email,
              cover: cover,
              resume: resume
            })
        end
    end
  end

  defp do_apply(conn, job, %{phone: phone, email: email} = info) do
    with {:ok, user} <- find_or_create_candidate(info),
         :ok <- ensure_no_open_application(user.id, job.id),
         {:ok, resume_url} <- Thn.Uploads.save_resume(info.resume, user.id),
         {:ok, _profile} <- upsert_profile(user, resume_url),
         {:ok, app} <- insert_application(user, job, info.cover, resume_url) do
      Logger.info(
        "[PublicApply] #{info.name} (#{phone}) applied to #{job.slug} — application #{app.id}"
      )

      json(conn, %{
        data: %{application_id: app.id, job: %{title: job.title, slug: job.slug}}
      })
    else
      {:error, :already_applied} ->
        conn
        |> put_status(422)
        |> json(%{
          error: "already_applied",
          message: "You already have an active application for this job."
        })

      {:error, :upload, reason} ->
        conn
        |> put_status(422)
        |> json(%{error: "resume_upload_failed", detail: to_string(reason)})

      {:error, %Ecto.Changeset{} = cs} ->
        conn
        |> put_status(422)
        |> json(%{error: "validation", details: changeset_errors(cs)})

      {:error, other} ->
        Logger.error("[PublicApply] failed for #{phone} → #{inspect(other)}")
        conn |> put_status(500) |> json(%{error: "apply_failed"})
    end
  end

  # Same identity ladder as the resume importer: phone first, then
  # email. Existing users get the candidate role appended (covers
  # employers testing their own job link) + name/email backfilled
  # only when blank — an anonymous web form is weaker evidence than
  # a resume re-import, so we don't overwrite here.
  defp find_or_create_candidate(%{name: name, phone: phone, email: email}) do
    found =
      Repo.get_by(User, phone: phone) ||
        (email && Repo.get_by(User, email: email))

    case found do
      nil ->
        %User{}
        |> User.changeset(%{
          phone: phone,
          name: name,
          email: email,
          roles: ["candidate"],
          active_role: "candidate",
          active: true
        })
        |> Repo.insert()

      %User{} = user ->
        patch =
          %{}
          |> put_if_blank(:name, user.name, name)
          |> put_if_blank(:email, user.email, email)
          |> then(fn p ->
            if "candidate" in (user.roles || []),
              do: p,
              else: Map.put(p, :roles, (user.roles || []) ++ ["candidate"])
          end)
          |> then(fn p ->
            if user.active, do: p, else: Map.put(p, :active, true)
          end)

        if patch == %{} do
          {:ok, user}
        else
          user |> User.changeset(patch) |> Repo.update()
        end
    end
  end

  defp put_if_blank(map, _key, current, _new) when is_binary(current) and current != "", do: map
  defp put_if_blank(map, _key, _current, nil), do: map
  defp put_if_blank(map, _key, _current, ""), do: map
  defp put_if_blank(map, key, _current, new), do: Map.put(map, key, new)

  defp ensure_no_open_application(user_id, job_id) do
    open? =
      from(a in App,
        where:
          a.candidate_user_id == ^user_id and a.job_id == ^job_id and
            a.status not in @closed_statuses
      )
      |> Repo.exists?()

    if open?, do: {:error, :already_applied}, else: :ok
  end

  defp upsert_profile(user, resume_url) do
    attrs = %{user_id: user.id, resume_url: resume_url}

    case Candidates.get_profile_by_user(user.id) do
      nil ->
        %Thn.Candidates.CandidateProfile{}
        |> Thn.Candidates.CandidateProfile.changeset(attrs)
        |> Repo.insert()

      profile ->
        profile
        |> Thn.Candidates.CandidateProfile.changeset(attrs)
        |> Repo.update()
    end
  end

  defp insert_application(user, job, cover, resume_url) do
    %App{}
    |> App.changeset(%{
      job_id: job.id,
      candidate_user_id: user.id,
      status: "applied",
      cover_letter: if(cover == "", do: nil, else: cover),
      resume_url_snapshot: resume_url,
      notes: "Applied via public job link."
    })
    |> Repo.insert()
  end

  # Indian mobile only, same rules as the resume extractor: 10 digits
  # starting 6-9, optional +91/91 prefix. Returns "+91XXXXXXXXXX" or nil.
  defp normalize_phone(nil), do: nil

  defp normalize_phone(p) when is_binary(p) do
    digits = String.replace(p, ~r/[^\d]/, "")

    cond do
      String.starts_with?(digits, "91") and String.length(digits) == 12 ->
        ten = String.slice(digits, 2, 10)
        if String.match?(ten, ~r/^[6-9]\d{9}$/), do: "+91" <> ten, else: nil

      String.length(digits) == 10 and String.match?(digits, ~r/^[6-9]\d{9}$/) ->
        "+91" <> digits

      true ->
        nil
    end
  end

  defp normalize_phone(_), do: nil

  defp normalize_email(nil), do: nil
  defp normalize_email(""), do: nil

  defp normalize_email(e) when is_binary(e) do
    t = e |> String.trim() |> String.downcase()
    if String.match?(t, ~r/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/), do: t, else: nil
  end

  defp normalize_email(_), do: nil

  defp changeset_errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
  end
end
