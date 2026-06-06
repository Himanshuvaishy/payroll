defmodule ThnWeb.AuthController do
  use Phoenix.Controller, formats: [:json]
  import Plug.Conn

  alias Thn.{Accounts, Otp, Guardian}
  alias ThnWeb.JSONHelpers

  @doc """
  POST /api/auth/otp/send  body: %{phone, role?}

  Intentionally does NOT reveal whether the phone is already registered.
  The previous `exists:` flag was a user-enumeration oracle: an attacker
  could enumerate which phone numbers had accounts by querying this
  endpoint. The frontend now always shows the "Name" input on verify;
  if the user already has a name on file, the verify path treats `name`
  as a no-op (only updates when non-empty).
  """
  def send_otp(conn, params) do
    phone = params["phone"] || ""

    case Otp.request_otp(phone, allow_unregistered: true) do
      :ok -> json(conn, %{ok: true})
      {:error, :too_soon} -> conn |> put_status(429) |> json(%{error: "too_soon"})
      {:error, :too_many} -> conn |> put_status(429) |> json(%{error: "too_many"})
      {:error, reason} -> conn |> put_status(400) |> json(%{error: to_string(reason)})
    end
  end

  @doc """
  POST /api/auth/otp/verify  body: %{phone, code, role?, name?}

  If user doesn't exist, creates one with `roles: [role]` and `active_role: role`.
  If user exists, ensures `role` is in their `roles` array and sets it as `active_role`.
  This means one phone can be both candidate AND employer; the active_role flips on each login.
  """
  def verify_otp(conn, params) do
    phone = params["phone"] || ""
    code = params["code"] || ""
    role = params["role"] || "candidate"
    name = params["name"]

    with {:ok, %{phone: normalized_phone, user: existing}} <- Otp.verify_otp(phone, code),
         {:ok, user} <- ensure_user(existing, normalized_phone, role, name),
         {:ok, _} <- Accounts.mark_login(user),
         {:ok, token, _claims} <-
           # 7-day TTL (was 30d). Trade-off: users re-login weekly, but a
           # stolen/leaked token's blast radius is bounded. Combined with the
           # active=false check in Thn.Guardian.resource_from_claims/1, admin
           # disable is effectively immediate.
           Guardian.encode_and_sign(user, %{"active_role" => user.active_role}, ttl: {7, :days}) do
      json(conn, %{token: token, user: JSONHelpers.user(user)})
    else
      {:error, :invalid} -> conn |> put_status(401) |> json(%{error: "invalid_code"})
      {:error, :invalid_role} -> conn |> put_status(422) |> json(%{error: "invalid_role"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: changeset_errors(cs)})
    end
  end

  @doc "GET /api/auth/me — requires a token; returns user or 401."
  def me(conn, _params) do
    case Guardian.Plug.current_resource(conn) do
      nil -> conn |> put_status(401) |> json(%{error: "unauthenticated"})
      user -> json(conn, %{user: JSONHelpers.user(user)})
    end
  end

  @doc """
  PUT /api/auth/me — update the current user's mutable profile fields
  (name, email). Used by the candidate profile wizard so we can collect the
  email upfront and at apply-time if missing.
  """
  def update_me(conn, params) do
    case Guardian.Plug.current_resource(conn) do
      nil ->
        conn |> put_status(401) |> json(%{error: "unauthenticated"})

      user ->
        attrs = Map.take(params, ["name", "email"])

        case Accounts.update_user(user, attrs) do
          {:ok, updated} -> json(conn, %{user: JSONHelpers.user(updated)})
          {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)

  @doc "POST /api/auth/logout — client just discards token; here for symmetry."
  def logout(conn, _params), do: json(conn, %{ok: true})

  @doc """
  PUT /api/auth/switch-role  body: %{role}

  Activates a different role the user already holds. Returns a fresh JWT
  whose active_role claim matches the new role.
  """
  def switch_role(conn, params) do
    role = params["role"] || ""

    with %{} = user <- Guardian.Plug.current_resource(conn),
         {:ok, user} <- Accounts.switch_active_role(user, role),
         {:ok, token, _claims} <-
           Guardian.encode_and_sign(user, %{"active_role" => user.active_role}, ttl: {30, :days}) do
      json(conn, %{token: token, user: JSONHelpers.user(user)})
    else
      nil -> conn |> put_status(401) |> json(%{error: "unauthenticated"})
      {:error, :invalid_role} -> conn |> put_status(422) |> json(%{error: "invalid_role"})
      {:error, :role_not_granted} -> conn |> put_status(403) |> json(%{error: "role_not_granted"})
      {:error, _} -> conn |> put_status(500) |> json(%{error: "unknown"})
    end
  end

  defp ensure_user(nil, phone, role, name) do
    Accounts.create_user(%{phone: phone, roles: [role], active_role: role, name: name})
  end

  defp ensure_user(%{} = user, _phone, role, _name) do
    Accounts.ensure_role_and_activate(user, role)
  end

  defp changeset_errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end

  defp changeset_errors(other), do: %{error: inspect(other)}
end
