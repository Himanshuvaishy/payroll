defmodule ThnWeb.Employer.DashboardController do
  @moduledoc """
  ATS employer Dashboard aggregations. GET /api/ats/employer/dashboard?range=30d
  Returns the headline stats + funnel + charts + activity feed for the
  signed-in employer's company. See Thn.EmployerDashboard.
  """
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Companies, EmployerDashboard}

  def overview(conn, params) do
    user = Guardian.Plug.current_resource(conn)

    case Companies.get_employer_profile_for_user(user.id) do
      nil ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      ep ->
        range = params["range"] || "30d"
        json(conn, %{data: EmployerDashboard.overview(ep.company.id, range)})
    end
  end
end
