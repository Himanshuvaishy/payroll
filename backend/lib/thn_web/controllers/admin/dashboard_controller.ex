defmodule ThnWeb.Admin.DashboardController do
  use Phoenix.Controller, formats: [:json]
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Accounts.User
  alias Thn.Companies.Company
  alias Thn.Jobs.Job
  alias Thn.Applications.Application

  def stats(conn, _params) do
    json(conn, %{
      data: %{
        users: Repo.aggregate(User, :count, :id),
        candidates: Repo.aggregate(from(u in User, where: "candidate" in u.roles), :count, :id),
        employers: Repo.aggregate(from(u in User, where: "employer" in u.roles), :count, :id),
        companies: Repo.aggregate(Company, :count, :id),
        verified_companies: Repo.aggregate(from(c in Company, where: c.verified == true), :count, :id),
        jobs_total: Repo.aggregate(Job, :count, :id),
        jobs_published: Repo.aggregate(from(j in Job, where: j.status == "published"), :count, :id),
        applications: Repo.aggregate(Application, :count, :id),
        applications_today:
          Repo.aggregate(
            from(a in Application,
              where: fragment("DATE(?)", a.inserted_at) == fragment("CURRENT_DATE")
            ),
            :count,
            :id
          )
      }
    })
  end
end
