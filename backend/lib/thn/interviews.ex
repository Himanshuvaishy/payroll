defmodule Thn.Interviews do
  @moduledoc "Interview scheduling. Scoped per company via application -> job."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Interviews.Interview
  alias Thn.Applications.Application
  alias Thn.Jobs.Job

  @doc "Get one, preloaded with application -> job + candidate."
  def get(id) do
    Repo.get(Interview, id)
    |> Repo.preload(application: [:candidate, job: :company])
  end

  @doc """
  List interviews belonging to this company. Optional filters:
    - :from / :to  (utc_datetime, half-open [from, to))
    - :upcoming (truthy → from = now, not yet completed/cancelled)
    - :status
  """
  def list_for_company(company_id, opts \\ []) do
    q =
      from(iv in Interview,
        join: a in Application, on: a.id == iv.application_id,
        join: j in Job, on: j.id == a.job_id,
        where: j.company_id == ^company_id,
        preload: [application: {a, [:candidate, job: :company]}],
        order_by: [asc: iv.scheduled_at]
      )

    q
    |> maybe_from(opts[:from])
    |> maybe_to(opts[:to])
    |> maybe_upcoming(opts[:upcoming])
    |> maybe_status(opts[:status])
    |> Repo.all()
  end

  def create(attrs, created_by_user_id) do
    %Interview{}
    |> Interview.changeset(Map.put(normalize(attrs), :created_by_user_id, created_by_user_id))
    |> Repo.insert()
    |> preload_after()
  end

  def update(%Interview{} = iv, attrs) do
    iv
    |> Interview.changeset(normalize(attrs))
    |> Repo.update()
    |> preload_after()
  end

  def delete(%Interview{} = iv), do: Repo.delete(iv)

  @doc "Does this interview belong to a job owned by `company_id`?"
  def belongs_to_company?(%Interview{} = iv, company_id) do
    iv = Repo.preload(iv, application: :job)
    iv.application && iv.application.job && iv.application.job.company_id == company_id
  end

  defp preload_after({:ok, iv}), do: {:ok, Repo.preload(iv, application: [:candidate, job: :company])}
  defp preload_after(other), do: other

  defp normalize(attrs) when is_map(attrs) do
    # Accept both string and atom keys; coerce scheduled_at if it comes
    # as ISO8601 string. CRITICAL: only parse_dt if scheduled_at is
    # actually present in the attrs map — partial updates like the
    # Complete button send {status: "completed"} alone, and we must NOT
    # inject scheduled_at=nil for those (would clobber the existing row
    # value + trip validate_required, giving a useless "validation" 422).
    # Repro: Om 2026-06-09 — clicking Complete on Nisha's interview
    # returned validation error because Map.update/4 inserts the
    # default when the key is missing.
    normalized =
      attrs
      |> Enum.map(fn {k, v} -> {to_string(k), v} end)
      |> Enum.into(%{})

    normalized =
      if Map.has_key?(normalized, "scheduled_at") do
        Map.update!(normalized, "scheduled_at", &parse_dt/1)
      else
        normalized
      end

    normalized
    |> Enum.map(fn {k, v} -> {String.to_atom(k), v} end)
    |> Enum.into(%{})
  end

  defp parse_dt(nil), do: nil
  defp parse_dt(%DateTime{} = d), do: DateTime.truncate(d, :second)
  defp parse_dt(s) when is_binary(s) do
    case DateTime.from_iso8601(s) do
      {:ok, dt, _} -> DateTime.truncate(dt, :second)
      _ -> s
    end
  end

  defp maybe_from(q, nil), do: q
  defp maybe_from(q, from), do: where(q, [iv], iv.scheduled_at >= ^from)

  defp maybe_to(q, nil), do: q
  defp maybe_to(q, to), do: where(q, [iv], iv.scheduled_at < ^to)

  defp maybe_upcoming(q, truthy) when truthy in [nil, false, "0", ""], do: q
  defp maybe_upcoming(q, _) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)
    where(q, [iv], iv.scheduled_at >= ^now and iv.status == "scheduled")
  end

  defp maybe_status(q, nil), do: q
  defp maybe_status(q, ""), do: q
  defp maybe_status(q, s), do: where(q, [iv], iv.status == ^s)
end
