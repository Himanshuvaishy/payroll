defmodule Thn.Applications do
  @moduledoc "Job applications from candidates to jobs."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Applications.{Application, ApplicationAnswer}
  alias Thn.Jobs

  def list_for_candidate(candidate_user_id) do
    Application
    |> where([a], a.candidate_user_id == ^candidate_user_id)
    |> preload(job: [:company, :city, :department])
    |> order_by([a], desc: a.inserted_at)
    |> Repo.all()
  end

  @doc """
  Aggregate applicant counts for every job belonging to `company_id`.

  Returns a map keyed by job_id:

      %{
        "<job-uuid>" => %{
          total: 12,
          new: 5,                # status_updated_at IS NULL (employer hasn't triaged)
          by_status: %{"applied" => 5, "shortlisted" => 3, "rejected" => 2, ...}
        }
      }

  Computed in a single grouped query so it scales with thousands of apps.
  """
  def stats_by_job(company_id) do
    rows =
      from(a in Application,
        join: j in assoc(a, :job),
        where: j.company_id == ^company_id,
        group_by: [a.job_id, a.status],
        select: %{
          job_id: a.job_id,
          status: a.status,
          count: count(a.id),
          untouched: sum(fragment("CASE WHEN ? IS NULL THEN 1 ELSE 0 END", a.status_updated_at))
        }
      )
      |> Repo.all()

    rows
    |> Enum.group_by(& &1.job_id)
    |> Enum.into(%{}, fn {jid, gs} ->
      total = gs |> Enum.map(& &1.count) |> Enum.sum()
      new_count = gs |> Enum.map(& (&1.untouched || 0)) |> Enum.sum()
      by_status = Enum.into(gs, %{}, fn g -> {g.status, g.count} end)
      {jid, %{total: total, new: new_count, by_status: by_status}}
    end)
  end

  @doc """
  Aggregate counts across all of a company's applications, keyed by status.

      %{total: 12, new: 5, by_status: %{"applied" => 5, "shortlisted" => 3}}
  """
  def status_counts_for_company(company_id) do
    rows =
      from(a in Application,
        join: j in assoc(a, :job),
        where: j.company_id == ^company_id,
        group_by: a.status,
        select: %{
          status: a.status,
          count: count(a.id),
          untouched: sum(fragment("CASE WHEN ? IS NULL THEN 1 ELSE 0 END", a.status_updated_at))
        }
      )
      |> Repo.all()

    total = rows |> Enum.map(& &1.count) |> Enum.sum()
    new_count = rows |> Enum.map(& (&1.untouched || 0)) |> Enum.sum()
    by_status = Enum.into(rows, %{}, fn r -> {r.status, r.count} end)
    %{total: total, new: new_count, by_status: by_status}
  end

  def list_for_company(company_id, opts \\ []) do
    Application
    |> join(:inner, [a], j in assoc(a, :job))
    |> where([_a, j], j.company_id == ^company_id)
    |> maybe_filter_status(opts[:status])
    |> maybe_filter_job(opts[:job_id])
    |> preload([
      [candidate: [candidate_profile: :location_city]],
      [answers: :screening_question],
      job: [:city, :department]
    ])
    |> order_by([a], desc: a.inserted_at)
    |> Repo.all()
  end

  def get(id),
    do:
      Repo.get(Application, id)
      |> Repo.preload([:candidate, [answers: :screening_question], job: :company])

  def apply_to_job(%{user_id: candidate_id, job_id: job_id} = attrs) do
    job = Jobs.get_job(job_id)
    answers = Map.get(attrs, :answers, []) || []

    cond do
      is_nil(job) ->
        {:error, :job_not_found}

      job.status != "published" ->
        {:error, :job_not_open}

      missing_required_answer?(job, answers) ->
        {:error, :missing_required_answer}

      true ->
        attrs_for_insert = %{
          job_id: job_id,
          candidate_user_id: candidate_id,
          cover_letter: attrs[:cover_letter],
          resume_url_snapshot: attrs[:resume_url],
          status: "applied"
        }

        Repo.transaction(fn ->
          case %Application{} |> Application.changeset(attrs_for_insert) |> Repo.insert() do
            {:ok, app} ->
              insert_answers!(app.id, answers)
              Repo.preload(app, [:candidate, [answers: :screening_question], job: :company])

            {:error, cs} ->
              Repo.rollback(cs)
          end
        end)
    end
  end

  defp missing_required_answer?(job, answers) do
    qs = job.screening_questions || []
    given_ids = MapSet.new(answers, fn a -> to_string(a["screening_question_id"] || a[:screening_question_id]) end)

    Enum.any?(qs, fn q ->
      q.required and
        (not MapSet.member?(given_ids, q.id) or
           blank_answer?(find_answer(answers, q.id)))
    end)
  end

  defp find_answer(answers, qid) do
    Enum.find(answers, fn a ->
      to_string(a["screening_question_id"] || a[:screening_question_id]) == to_string(qid)
    end)
  end

  defp blank_answer?(nil), do: true
  defp blank_answer?(a), do: String.trim(to_string(a["answer"] || a[:answer] || "")) == ""

  defp insert_answers!(_application_id, []), do: :ok

  defp insert_answers!(application_id, answers) do
    Enum.each(answers, fn raw ->
      attrs = %{
        "application_id" => application_id,
        "screening_question_id" =>
          to_string(raw["screening_question_id"] || raw[:screening_question_id]),
        "answer" => to_string(raw["answer"] || raw[:answer] || "")
      }

      if attrs["screening_question_id"] != "" and attrs["answer"] != "" do
        %ApplicationAnswer{}
        |> ApplicationAnswer.changeset(attrs)
        |> Repo.insert!()
      end
    end)
  end

  def update_status(%Application{} = a, status, updated_by_user_id) do
    a
    |> Application.changeset(%{
      status: status,
      status_updated_at: DateTime.utc_now() |> DateTime.truncate(:second),
      status_updated_by_id: updated_by_user_id
    })
    |> Repo.update()
  end

  @doc "Count applications attached to a job. Used by the job delete-confirm warning so HR sees how many candidates a delete will remove (delete cascades). Per ATS CRUD audit 2026-06-25."
  def count_for_job(job_id) do
    from(app in Application, where: app.job_id == ^job_id)
    |> Repo.aggregate(:count, :id)
  end

  @doc """
  Hard-delete an application + its dependents (answers, interviews).
  No audit trail remains — the row vanishes from "Previous applications
  by this candidate" entirely. Used by HR for demo/test cleanups and
  true mistakes; the default Remove flow stays soft (status=withdrawn).
  The candidate User / profile / resume are NOT touched — only the
  job-application link. Divya 2026-06-10.
  """
  def hard_delete(%Application{} = a) do
    Repo.transaction(fn ->
      from(ans in ApplicationAnswer, where: ans.application_id == ^a.id)
      |> Repo.delete_all()

      from(iv in Thn.Interviews.Interview, where: iv.application_id == ^a.id)
      |> Repo.delete_all()

      case Repo.delete(a) do
        {:ok, deleted} -> deleted
        {:error, cs} -> Repo.rollback(cs)
      end
    end)
  end

  # Revised 2026-06-09 — no-show no longer auto-blacklists. Manager
  # changed the rule: the candidate CAN re-apply, but the admin
  # should see prior trial outcomes in the applicant detail so they
  # can decide whether to schedule another trial or not. The
  # `blacklisted` field stays on the schema for explicit admin
  # blacklisting in the future (rare; kept disconnected from
  # automated flows).
  @doc """
  Return every prior application for the same candidate at the same
  company, excluding the current application. Surfaced on the admin
  applicant detail page so HR sees "Trial Scheduled" / "No Show for
  Trial" / etc. from past attempts before deciding what to do with
  this one.
  """
  @doc """
  Returns a MapSet of candidate_user_ids who have at least one
  no-show application at this company. Used by the Pipeline /
  Applicants list views to surface a ⚠ "prior no-show" chip next
  to the candidate's name so HR sees the history without having
  to click into each profile. Manager (Divya) 2026-06-10 — "admin
  should know his history that his trial was scheduled and he did
  not turn up".

  Single query — O(1) on the response building side regardless of
  applicant count. Statuses checked: no_show_for_trial (kitchen
  trial flow) + no_show (lateral check-in no-show).
  """
  def candidate_ids_with_no_show(company_id) do
    # company_id is a UUID (binary) in the Thn schemas, not an integer
    # like the payroll-side employees table. The is_integer guard I
    # had here originally was wrong and broke the Pipeline + Applicants
    # endpoints. Removed 2026-06-10.
    from(a in Application,
      join: j in assoc(a, :job),
      where:
        j.company_id == ^company_id and
          a.status in ["no_show_for_trial", "no_show"],
      distinct: true,
      select: a.candidate_user_id
    )
    |> Repo.all()
    |> MapSet.new()
  end

  def candidate_history(%Application{} = current) do
    current = Repo.preload(current, job: [])
    company_id = current.job && current.job.company_id

    if company_id do
      from(a in Application,
        join: j in assoc(a, :job),
        where:
          a.candidate_user_id == ^current.candidate_user_id and
            j.company_id == ^company_id and
            a.id != ^current.id,
        preload: [job: j],
        order_by: [desc: a.status_updated_at, desc: a.inserted_at]
      )
      |> Repo.all()
    else
      []
    end
  end

  @doc """
  Update the free-form notes blob on an application.

  Optimistic-lock: if `expected_updated_at` is given, the update only proceeds
  when the row's current `updated_at` matches. Mismatch returns
  `{:error, :stale, current_app}` so the caller can show the latest server-side
  notes instead of silently clobbering a teammate's edit.

  Pass `expected_updated_at: :skip` (or omit it) for the legacy unconditional path.
  """
  def update_notes(%Application{} = a, notes, opts \\ []) when is_binary(notes) or is_nil(notes) do
    case Keyword.get(opts, :expected_updated_at) do
      nil ->
        do_update_notes(a, notes)

      :skip ->
        do_update_notes(a, notes)

      %DateTime{} = expected ->
        if datetimes_equal?(a.updated_at, expected) do
          do_update_notes(a, notes)
        else
          {:error, :stale, a}
        end

      iso when is_binary(iso) ->
        case DateTime.from_iso8601(iso) do
          {:ok, dt, _} ->
            if datetimes_equal?(a.updated_at, dt) do
              do_update_notes(a, notes)
            else
              {:error, :stale, a}
            end
          _ ->
            do_update_notes(a, notes)
        end
    end
  end

  defp do_update_notes(%Application{} = a, notes) do
    a
    |> Application.changeset(%{notes: notes})
    |> Repo.update()
  end

  # Both sides truncated to :second to match the DB storage; otherwise a
  # microsecond-precision client timestamp would never match.
  defp datetimes_equal?(%DateTime{} = a, %DateTime{} = b) do
    DateTime.truncate(a, :second) == DateTime.truncate(b, :second)
  end
  defp datetimes_equal?(_, _), do: false

  @doc """
  Mark an application as "seen" by an employer. No-op if already seen so the
  first-view timestamp is preserved. Called when the employer expands the
  applicant card.
  """
  def mark_seen(%Application{seen_at: %DateTime{}} = a), do: {:ok, a}

  def mark_seen(%Application{} = a) do
    a
    |> Application.changeset(%{
      seen_at: DateTime.utc_now() |> DateTime.truncate(:second)
    })
    |> Repo.update()
  end

  @doc """
  Applicants database view for an employer — every application this company
  has ever received, de-duplicated by candidate email (falls back to phone
  when email is missing). Returns a list of `%{candidate, applications: [...]}`
  buckets sorted by most-recent application.
  """
  def database_for_company(company_id) do
    rows =
      from(a in Application,
        join: j in assoc(a, :job),
        join: u in assoc(a, :candidate),
        left_join: d in assoc(j, :department),
        where: j.company_id == ^company_id,
        order_by: [desc: a.inserted_at],
        preload: [job: {j, department: d}, candidate: u]
      )
      |> Repo.all()

    # Group by email (lower-cased) or fallback to phone for emailless accounts.
    rows
    |> Enum.group_by(fn a ->
      e = a.candidate && a.candidate.email
      if is_binary(e) and String.trim(e) != "",
        do: {:email, String.downcase(String.trim(e))},
        else: {:phone, a.candidate && a.candidate.phone}
    end)
    |> Enum.map(fn {_key, apps} ->
      first = hd(apps)
      %{
        candidate: first.candidate,
        total: length(apps),
        latest_applied_at: first.inserted_at,
        applications: apps
      }
    end)
    |> Enum.sort_by(& &1.latest_applied_at, {:desc, NaiveDateTime})
  end

  @doc """
  Per-job applicant counts for an employer's company. Returns
  `%{job_id => %{total:, new:, applied:, shortlisted:, ...}}` where
  `new` is `seen_at IS NULL` (independent of status).
  """
  def stats_for_company(company_id) do
    by_status =
      from(a in Application,
        join: j in assoc(a, :job),
        where: j.company_id == ^company_id,
        group_by: [j.id, a.status],
        select: {j.id, a.status, count(a.id)}
      )
      |> Repo.all()

    new_counts =
      from(a in Application,
        join: j in assoc(a, :job),
        where: j.company_id == ^company_id and is_nil(a.seen_at),
        group_by: j.id,
        select: {j.id, count(a.id)}
      )
      |> Repo.all()
      |> Map.new()

    by_status
    |> Enum.reduce(%{}, fn {jid, status, n}, acc ->
      bucket = Map.get(acc, jid, %{total: 0})
      bucket =
        bucket
        |> Map.put(String.to_atom(status), n)
        |> Map.update(:total, n, &(&1 + n))

      Map.put(acc, jid, bucket)
    end)
    |> Enum.into(%{}, fn {jid, bucket} ->
      {jid, Map.put(bucket, :new, Map.get(new_counts, jid, 0))}
    end)
  end

  def withdraw(%Application{} = a) do
    a
    |> Application.changeset(%{
      status: "withdrawn",
      status_updated_at: DateTime.utc_now() |> DateTime.truncate(:second)
    })
    |> Repo.update()
  end

  defp maybe_filter_status(q, nil), do: q
  defp maybe_filter_status(q, ""), do: q
  defp maybe_filter_status(q, status), do: where(q, [a], a.status == ^status)

  defp maybe_filter_job(q, nil), do: q
  defp maybe_filter_job(q, ""), do: q
  defp maybe_filter_job(q, job_id), do: where(q, [a], a.job_id == ^job_id)
end
