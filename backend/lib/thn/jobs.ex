defmodule Thn.Jobs do
  @moduledoc "Job listings + screening questions."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Jobs.{Job, ScreeningQuestion}

  @doc """
  List jobs with filtering. Default: only published, not expired.
  opts:
    :city_id, :department_id, :role_type, :q (text), :company_id
    :status (default :published), :include_drafts
    :limit, :offset
  """
  def list_jobs(opts \\ []) do
    Job
    |> filter_status(opts)
    |> filter_not_expired(opts)
    |> filter_company_not_deleted(opts)
    |> maybe_eq(:city_id, opts[:city_id])
    |> maybe_eq(:department_id, opts[:department_id])
    |> maybe_eq(:role_type, opts[:role_type])
    |> maybe_eq(:company_id, opts[:company_id])
    |> maybe_search(opts[:q])
    |> preload([:company, :city, :department])
    |> order_by([j], desc: j.published_at)
    |> maybe_limit(opts[:limit])
    |> maybe_offset(opts[:offset])
    |> Repo.all()
  end

  # When the company is soft-deleted, hide its jobs from non-admin queries.
  # Pass `include_deleted_companies: true` (e.g. from /admin/jobs) to keep them.
  defp filter_company_not_deleted(q, opts) do
    if Keyword.get(opts, :include_deleted_companies, false) do
      q
    else
      from j in q,
        join: c in assoc(j, :company),
        where: c.status != "deleted"
    end
  end

  def count_jobs(opts \\ []) do
    Job
    |> filter_status(opts)
    |> filter_not_expired(opts)
    |> maybe_eq(:city_id, opts[:city_id])
    |> maybe_eq(:department_id, opts[:department_id])
    |> maybe_eq(:role_type, opts[:role_type])
    |> maybe_eq(:company_id, opts[:company_id])
    |> maybe_search(opts[:q])
    |> Repo.aggregate(:count, :id)
  end

  def get_job(id), do: Repo.get(Job, id) |> Repo.preload([:company, :city, :department, :screening_questions])
  def get_job_by_slug(slug), do: Repo.get_by(Job, slug: slug) |> Repo.preload([:company, :city, :department, :screening_questions])

  def create_job(attrs) do
    # company_id/posted_by_user_id come from the controller's trusted context,
    # not the request body — so we use system_changeset to allow those fields.
    do_create_job(attrs)
  end

  defp do_create_job(attrs) do
    %Job{}
    |> Job.system_changeset(attrs)
    |> Repo.insert()
  end

  # Public update — mass-assignment safe. Employer-facing controllers
  # call this with the request body verbatim; sensitive fields are stripped
  # at the changeset level.
  def update_job(%Job{} = j, attrs), do: j |> Job.changeset(attrs) |> Repo.update()

  # System update — only call from trusted internal code (publish/close
  # toggles, counter resets, admin tools). Allows :status, :published_at, etc.
  defp system_update_job(%Job{} = j, attrs), do: j |> Job.system_changeset(attrs) |> Repo.update()

  def delete_job(%Job{} = j), do: Repo.delete(j)

  def publish(%Job{} = j) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)
    system_update_job(j, %{status: "published", published_at: now})
  end

  def close(%Job{} = j), do: system_update_job(j, %{status: "closed"})

  @doc """
  Public job lookup — returns a job by slug ONLY if it is currently published
  and the owning company is active. Used by the unauthenticated public job
  detail endpoint. Returns nil if the job exists but isn't visible (caller
  can't distinguish from a true 404 — intentional, prevents draft enumeration).
  """
  def get_public_job_by_slug(slug) do
    from(j in Job,
      join: c in assoc(j, :company),
      where: j.slug == ^slug and j.status == "published" and c.status == "active",
      preload: [:company, :city, :department, :screening_questions]
    )
    |> Repo.one()
  end

  def increment_views(%Job{} = j) do
    from(x in Job, where: x.id == ^j.id)
    |> Repo.update_all(inc: [views_count: 1])

    :ok
  end

  def increment_apply_started(%Job{} = j) do
    from(x in Job, where: x.id == ^j.id)
    |> Repo.update_all(inc: [apply_started_count: 1])

    :ok
  end

  # ── Screening questions ──────────────────────────────────
  def list_screening_questions(job_id) do
    ScreeningQuestion
    |> where([q], q.job_id == ^job_id)
    |> order_by([q], asc: q.position, asc: q.inserted_at)
    |> Repo.all()
  end

  def get_screening_question!(id), do: Repo.get!(ScreeningQuestion, id)

  def create_screening_question(attrs) do
    %ScreeningQuestion{} |> ScreeningQuestion.changeset(attrs) |> Repo.insert()
  end

  def update_screening_question(%ScreeningQuestion{} = q, attrs),
    do: q |> ScreeningQuestion.changeset(attrs) |> Repo.update()

  def delete_screening_question(%ScreeningQuestion{} = q), do: Repo.delete(q)

  @doc """
  Replace a job's screening questions with the given list. Each input is a
  map %{"question" => ..., "required" => bool?, "position" => int?}.
  """
  def replace_screening_questions(job_id, questions) when is_list(questions) do
    Repo.transaction(fn ->
      Repo.delete_all(from q in ScreeningQuestion, where: q.job_id == ^job_id)

      questions
      |> Enum.with_index()
      |> Enum.map(fn {attrs, idx} ->
        attrs =
          attrs
          |> stringify()
          |> Map.take(["question", "question_type", "options", "required"])
          |> Map.put("job_id", job_id)
          |> Map.put_new("position", idx)

        case create_screening_question(attrs) do
          {:ok, q} -> q
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
    end)
  end

  defp stringify(m) when is_map(m) do
    Map.new(m, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      pair -> pair
    end)
  end

  # ── helpers ─────────────────────────────────────────────
  defp filter_status(q, opts) do
    cond do
      Keyword.get(opts, :include_drafts, false) -> q
      status = opts[:status] -> where(q, [j], j.status == ^to_string(status))
      true -> where(q, [j], j.status == "published")
    end
  end

  defp filter_not_expired(q, opts) do
    if Keyword.get(opts, :include_expired, false) do
      q
    else
      now = DateTime.utc_now()
      where(q, [j], is_nil(j.expires_at) or j.expires_at > ^now)
    end
  end

  defp maybe_eq(q, _f, nil), do: q
  defp maybe_eq(q, _f, ""), do: q
  defp maybe_eq(q, field, val), do: where(q, [j], field(j, ^field) == ^val)

  defp maybe_search(q, nil), do: q
  defp maybe_search(q, ""), do: q

  defp maybe_search(q, term) do
    like = "%#{term}%"
    where(q, [j], ilike(j.title, ^like) or ilike(j.description, ^like))
  end

  defp maybe_limit(q, nil), do: limit(q, 50)
  defp maybe_limit(q, n) when is_integer(n), do: limit(q, ^n)
  defp maybe_limit(q, n) when is_binary(n), do: limit(q, ^String.to_integer(n))

  defp maybe_offset(q, nil), do: q
  defp maybe_offset(q, n) when is_integer(n), do: offset(q, ^n)
  defp maybe_offset(q, n) when is_binary(n), do: offset(q, ^String.to_integer(n))
end
