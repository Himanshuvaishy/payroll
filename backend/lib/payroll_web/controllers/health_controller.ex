defmodule PayrollWeb.HealthController do
  use PayrollWeb, :controller

  alias Payroll.Repo

  def show(conn, _params) do
    db_status =
      try do
        Ecto.Adapters.SQL.query!(Repo, "SELECT 1", [])
        "ok"
      rescue
        e -> "error: #{Exception.message(e)}"
      end

    json(conn, %{
      status: "ok",
      app: "payroll",
      version: Application.spec(:payroll, :vsn) |> to_string(),
      database: db_status,
      time: DateTime.utc_now()
    })
  end
end
