defmodule Thn.EmployerDashboard do
  @moduledoc """
  Aggregations behind the ATS employer Dashboard (mirrors THN India's
  /employer/dashboard): headline stat cards, hiring funnel, applications
  over time, top jobs, status mix, recent activity, and this week's
  interviews — all scoped to the employer's company.

  `range` is one of "7d" | "30d" | "90d" | "all" and bounds the
  time-sensitive numbers (applicants, applications-over-time, top jobs).
  Current-state counts (funnel, shortlisted/in-interview/hired) are NOT
  range-bound — they reflect where candidates stand right now.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Applications.Application
  alias Thn.Jobs.Job
  alias Thn.Interviews.Interview
  alias Thn.Accounts.User

  # Ordered active pipeline stages for the funnel. Legacy "interview"
  # folds into "trial_scheduled"; terminal/parked states (rejected,
  # no_show*, on_hold, withdrawn) live in the status-mix breakdown
  # instead of the funnel.
  @funnel_stages [
    {"applied", "Applied"},
    {"shortlisted", "Shortlisted"},
    {"trial_scheduled", "Trial"},
    {"offered", "Offered"},
    {"accepted", "Accepted"},
    {"hired", "Hired"},
    {"joined", "Joined"}
  ]

  def overview(company_id, range \\ "30d") do
    days = days_for(range)
    now = DateTime.utc_now()
    since = days && DateTime.add(now, -days * 86_400, :second)

    job_ids = Repo.all(from(j in Job, where: j.company_id == ^company_id, select: j.id))

    # One grouped pass over the company's applications → status => count.
    # Reused by the funnel, status mix, and the current-state stat cards.
    status_counts =
      from(a in Application,
        where: a.job_id in ^job_ids,
        group_by: a.status,
        select: {a.status, count(a.id)}
      )
      |> Repo.all()
      |> Map.new()

    %{
      range: range,
      stats: stats(company_id, job_ids, status_counts, since, now),
      funnel: funnel(status_counts),
      status_mix: status_mix(status_counts),
      applications_over_time: over_time(job_ids, since),
      top_jobs: top_jobs(company_id, since),
      recent_activity: recent_activity(job_ids),
      upcoming_interviews: upcoming_interviews(job_ids, now),
      upcoming_joinings: upcoming_joinings(job_ids, Date.utc_today())
    }
  end

  # ---- stat cards ----

  defp stats(company_id, job_ids, sc, since, now) do
    active_jobs =
      Repo.aggregate(
        from(j in Job, where: j.company_id == ^company_id and j.status == "published"),
        :count,
        :id
      )

    total_jobs = Repo.aggregate(from(j in Job, where: j.company_id == ^company_id), :count, :id)

    applicants = count_apps(job_ids, since, nil)

    {prior, delta_pct} =
      if since do
        # Prior equal-length window, for the "+X% vs prior period" line.
        span = DateTime.diff(now, since, :second)
        prior_since = DateTime.add(since, -span, :second)
        prior = count_apps(job_ids, prior_since, since)
        {prior, pct_change(applicants, prior)}
      else
        {nil, nil}
      end

    %{
      active_jobs: active_jobs,
      total_jobs: total_jobs,
      applicants: applicants,
      applicants_prior: prior,
      applicants_delta_pct: delta_pct,
      shortlisted: Map.get(sc, "shortlisted", 0),
      in_interview: Map.get(sc, "trial_scheduled", 0) + Map.get(sc, "interview", 0),
      hired: Map.get(sc, "hired", 0) + Map.get(sc, "joined", 0)
    }
  end

  defp count_apps(job_ids, from_dt, to_dt) do
    q = from(a in Application, where: a.job_id in ^job_ids)
    q = if from_dt, do: where(q, [a], a.inserted_at >= ^from_dt), else: q
    q = if to_dt, do: where(q, [a], a.inserted_at < ^to_dt), else: q
    Repo.aggregate(q, :count, :id)
  end

  defp pct_change(_now_v, nil), do: nil
  defp pct_change(now_v, 0), do: if(now_v > 0, do: 100, else: 0)
  defp pct_change(now_v, prior), do: round((now_v - prior) / prior * 100)

  # ---- funnel + status mix ----

  defp funnel(sc) do
    Enum.map(@funnel_stages, fn {key, label} ->
      base = Map.get(sc, key, 0)
      count = if key == "trial_scheduled", do: base + Map.get(sc, "interview", 0), else: base
      %{stage: key, label: label, count: count}
    end)
  end

  defp status_mix(sc) do
    sc
    |> Enum.map(fn {status, count} -> %{status: status, count: count} end)
    |> Enum.sort_by(& &1.count, :desc)
  end

  # ---- applications over time (daily buckets) ----

  defp over_time(job_ids, since) do
    q = from(a in Application, where: a.job_id in ^job_ids)
    q = if since, do: where(q, [a], a.inserted_at >= ^since), else: q

    from(a in q,
      group_by: fragment("date_trunc('day', ?)", a.inserted_at),
      order_by: fragment("date_trunc('day', ?)", a.inserted_at),
      select: {
        fragment("to_char(date_trunc('day', ?), 'YYYY-MM-DD')", a.inserted_at),
        count(a.id)
      }
    )
    |> Repo.all()
    |> Enum.map(fn {date, count} -> %{date: date, count: count} end)
  end

  # ---- top jobs by applicants in range ----

  defp top_jobs(company_id, since) do
    q =
      from(a in Application,
        join: j in Job,
        on: j.id == a.job_id,
        where: j.company_id == ^company_id
      )

    q = if since, do: where(q, [a, _j], a.inserted_at >= ^since), else: q

    from([a, j] in q,
      group_by: [j.id, j.title],
      order_by: [desc: count(a.id)],
      limit: 5,
      select: %{job_id: j.id, title: j.title, applicants: count(a.id)}
    )
    |> Repo.all()
  end

  # ---- recent activity (latest status changes / applications) ----

  defp recent_activity(job_ids) do
    from(a in Application,
      join: u in User,
      on: u.id == a.candidate_user_id,
      join: j in Job,
      on: j.id == a.job_id,
      where: a.job_id in ^job_ids,
      order_by: [desc: coalesce(a.status_updated_at, a.inserted_at)],
      limit: 8,
      select: %{
        candidate: u.name,
        job: j.title,
        status: a.status,
        at: coalesce(a.status_updated_at, a.inserted_at)
      }
    )
    |> Repo.all()
  end

  # ---- this week's interviews ----

  defp upcoming_interviews(job_ids, now) do
    horizon = DateTime.add(now, 30 * 86_400, :second)

    from(iv in Interview,
      join: a in Application,
      on: a.id == iv.application_id,
      join: u in User,
      on: u.id == a.candidate_user_id,
      join: j in Job,
      on: j.id == a.job_id,
      where:
        a.job_id in ^job_ids and iv.status in ["scheduled", "rescheduled"] and
          iv.scheduled_at >= ^now and iv.scheduled_at <= ^horizon,
      order_by: [asc: iv.scheduled_at],
      limit: 10,
      select: %{
        candidate: u.name,
        job: j.title,
        at: iv.scheduled_at,
        mode: iv.mode
      }
    )
    |> Repo.all()
  end

  # ---- upcoming joinings (onboarded candidates whose joining date is today or later) ----

  defp upcoming_joinings(job_ids, today) do
    from(a in Application,
      join: e in Payroll.HR.Employee,
      on: e.id == a.payroll_employee_id,
      join: u in User,
      on: u.id == a.candidate_user_id,
      join: j in Job,
      on: j.id == a.job_id,
      where:
        a.job_id in ^job_ids and not is_nil(a.payroll_employee_id) and
          e.date_of_joining > ^today,
      order_by: [asc: e.date_of_joining],
      limit: 10,
      select: %{
        candidate: u.name,
        job: j.title,
        joining_date: e.date_of_joining,
        code: a.payroll_employee_code
      }
    )
    |> Repo.all()
  end

  defp days_for("7d"), do: 7
  defp days_for("90d"), do: 90
  defp days_for("all"), do: nil
  defp days_for(_), do: 30
end
