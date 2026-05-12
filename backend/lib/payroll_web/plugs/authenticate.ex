defmodule PayrollWeb.Plugs.Authenticate do
  @moduledoc """
  Reads `Authorization: Bearer <token>` from the request, verifies it,
  and assigns `:current_user`. Halts with 401 if the token is missing
  or invalid.
  """

  import Plug.Conn
  alias Payroll.Accounts

  def init(opts), do: opts

  def call(conn, _opts) do
    with [token] <- get_req_header(conn, "authorization") |> Enum.map(&strip_bearer/1),
         {:ok, user} <- Accounts.verify_user_token(token) do
      assign(conn, :current_user, user)
    else
      _ -> unauthorized(conn)
    end
  end

  defp strip_bearer("Bearer " <> token), do: token
  defp strip_bearer(other), do: other

  defp unauthorized(conn) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(401, Jason.encode!(%{error: "unauthorized"}))
    |> halt()
  end
end
