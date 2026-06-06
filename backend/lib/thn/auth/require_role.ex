defmodule Thn.Auth.RequireRole do
  @moduledoc """
  Guards routes by `active_role`. A user may hold multiple roles (e.g. both
  candidate and employer); the active role is set on login and on
  /api/auth/switch-role. Admins bypass all role checks.
  """
  import Plug.Conn

  def init(opts), do: opts

  def call(conn, opts) do
    required = Keyword.fetch!(opts, :role) |> to_string()
    user = Guardian.Plug.current_resource(conn)
    claims = Guardian.Plug.current_claims(conn) || %{}
    token_role = claims["active_role"]

    cond do
      user == nil ->
        conn |> send_json(401, %{error: "unauthenticated"}) |> halt()

      "admin" in (user.roles || []) ->
        conn

      token_role == required and required in (user.roles || []) ->
        conn

      true ->
        conn
        |> send_json(403, %{
          error: "forbidden",
          required_role: required,
          active_role: token_role || user.active_role
        })
        |> halt()
    end
  end

  defp send_json(conn, status, body) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(status, Jason.encode!(body))
  end
end
