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
         {:ok, phone_e164} <- require_phone(extracted),
         {:ok, %{user: user, existing?: existing?}} <-
           find_or_create_candidate(extracted, phone_e164),
         {:ok, resume_url} <- Uploads.save_resume(upload, user.id),
         {:ok, profile} <- upsert_profile(user, extracted, resume_url) do
      json(conn, %{
        candidate: %{
          id: user.id,
          name: user.name,
          phone: user.phone,
          email: user.email,
          college: profile.college_other,
          resume_url: profile.resume_url
        },
        existing: existing?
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

      {:error, :missing_phone} ->
        conn
        |> put_status(422)
        |> json(%{
          error: "missing_phone",
          message:
            "No mobile number found in the resume. Add the candidate manually from the Applicants page."
        })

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

  # ---------- private ----------

  defp require_phone(%{phone: p}) when is_binary(p) and p != "", do: {:ok, p}
  defp require_phone(_), do: {:error, :missing_phone}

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
