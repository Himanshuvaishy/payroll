defmodule ThnWeb.JobController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Jobs
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    opts = [
      city_id: params["city_id"],
      department_id: params["department_id"],
      role_type: params["role_type"],
      company_id: params["company_id"],
      q: params["q"],
      limit: params["limit"],
      offset: params["offset"]
    ]

    list = Jobs.list_jobs(opts)
    total = Jobs.count_jobs(opts)
    json(conn, %{data: Enum.map(list, &JSONHelpers.job/1), total: total})
  end

  def show(conn, %{"slug" => slug}) do
    # Public endpoint: only published jobs of active companies are visible.
    # Drafts / closed / expired jobs and jobs of suspended companies 404.
    case Jobs.get_public_job_by_slug(slug) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        Jobs.increment_views(job)
        json(conn, %{data: JSONHelpers.job(job)})
    end
  end

  @doc """
  POST /api/jobs/:slug/apply-started
  Public, fire-and-forget — bumped from the apply page once per visit. No
  auth required (apply page itself is gated client-side, and we're just
  counting funnel drop-off).
  """
  def apply_started(conn, %{"slug" => slug}) do
    # Same visibility rule as show/2: don't bump counters on hidden jobs.
    case Jobs.get_public_job_by_slug(slug) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        Jobs.increment_apply_started(job)
        json(conn, %{ok: true})
    end
  end
end
