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
         {:ok, user} <- Accounts.verify_user_token(token),
         true <- Accounts.user_active?(user) do
      assign(conn, :current_user, user)
    else
      false ->
        # Token is valid but the user's account has been deactivated
        # since the token was issued (e.g. admin flipped status from
        # "active" to "terminated"). Return a distinct error code so
        # the frontend can show a "your account has been deactivated"
        # message and force a sign-out, instead of looking like a stale
        # token (which would normally trigger a quiet redirect to login
        # with no explanation). Added 2026-06-04.
        account_disabled(conn)

      _ ->
        unauthorized(conn)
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

  defp account_disabled(conn) do
    body =
      Jason.encode!(%{
        error: "account_disabled",
        message:
          "Your account is no longer active. Please contact your admin if this is unexpected."
      })

    conn
    |> put_resp_content_type("application/json")
    |> send_resp(401, body)
    |> halt()
  end
end
