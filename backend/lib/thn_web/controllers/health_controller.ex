defmodule ThnWeb.HealthController do
  use Phoenix.Controller, formats: [:json]

  @doc """
  GET /api/health
  Lightweight liveness probe. Returns 200 with a small JSON when:
    - the process is up
    - the DB pool can be checked out
  Returns 503 if the DB is unreachable. This is what UptimeRobot pings.
  """
  def show(conn, _params) do
    case Ecto.Adapters.SQL.query(Payroll.Repo, "SELECT 1", [], timeout: 2_000) do
      {:ok, _} ->
        json(conn, %{
          status: "ok",
          version: Application.spec(:thn, :vsn) |> to_string(),
          time: DateTime.utc_now() |> DateTime.to_iso8601()
        })

      {:error, reason} ->
        conn
        |> put_status(503)
        |> json(%{status: "degraded", reason: inspect(reason)})
    end
  end
end
