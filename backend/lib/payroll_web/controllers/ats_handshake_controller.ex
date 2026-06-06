defmodule PayrollWeb.AtsHandshakeController do
  @moduledoc """
  Single-sign-on bridge between the payroll and ATS halves of the
  merged app. Reached via `POST /api/v1/ats/sso-handoff` from the
  ModeToggle button in the topbar.

  Flow:
    1. Caller is already authenticated as a payroll user (the route
       goes through the :authenticated pipeline).
    2. `Payroll.AtsBridge.ensure_thn_user_for/1` returns or provisions
       the matching Thn.Accounts.User (find-or-create by phone).
    3. `Payroll.AtsBridge.mint_jwt/1` returns a Guardian JWT scoped to
       /api/ats/* routes.
    4. We return `{ token, thn_user_id, roles }` — frontend stashes
       the token as `ats_token` in localStorage and redirects to
       `/ats/employer/dashboard`.

  No second OTP, no second password, no second login screen. The
  payroll session is the source of truth.
  """
  use PayrollWeb, :controller

  alias Payroll.AtsBridge

  def handoff(%{assigns: %{current_user: payroll_user}} = conn, _params) do
    with {:ok, thn_user} <- AtsBridge.ensure_thn_user_for(payroll_user),
         {:ok, jwt} <- AtsBridge.mint_jwt(thn_user) do
      json(conn, %{
        token: jwt,
        thn_user_id: thn_user.id,
        roles: thn_user.roles,
        active_role: thn_user.active_role
      })
    else
      {:error, reason} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "handshake_failed", reason: inspect(reason)})
    end
  end

  def handoff(conn, _params) do
    conn
    |> put_status(:unauthorized)
    |> json(%{error: "unauthenticated"})
  end
end
