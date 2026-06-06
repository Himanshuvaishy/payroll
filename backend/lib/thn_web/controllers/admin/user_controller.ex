defmodule ThnWeb.Admin.UserController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Accounts, Admin}
  alias Payroll.Repo
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Admin.list_users(role: params["role"], active: params["active"], q: params["q"])
    json(conn, %{data: Enum.map(list, &JSONHelpers.user/1)})
  end

  def show(conn, %{"id" => id}) do
    case Admin.get_user_full(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      full ->
        json(conn, %{
          data: %{
            user: JSONHelpers.user(full.user),
            candidate_profile: JSONHelpers.candidate_profile(full.candidate_profile),
            employer_profile: JSONHelpers.employer_profile(full.employer_profile),
            applications: Enum.map(full.applications, &JSONHelpers.application/1),
            documents: Enum.map(full.documents, &JSONHelpers.candidate_document/1),
            team_memberships: Enum.map(full.team_memberships, &JSONHelpers.company_member/1)
          }
        })
    end
  end

  def update(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)

    with %{} = u <- Accounts.get_user(id),
         {:ok, updated} <- Accounts.update_user(u, Map.drop(params, ["id"])) do
      _ = Thn.AdminAudit.log(admin.id, "user.update", "user",
        target_id: u.id, before: %{name: u.name, email: u.email}, after: %{name: updated.name, email: updated.email}
      )
      json(conn, %{data: JSONHelpers.user(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)

    case Accounts.get_user(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      u ->
        Repo.delete(u)
        _ = Thn.AdminAudit.log(admin.id, "user.delete", "user", target_id: u.id, before: %{phone: u.phone})
        json(conn, %{ok: true})
    end
  end

  def disable(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    with %{} = u <- Accounts.get_user(id),
         {:ok, updated} <- Admin.disable_user(admin.id, u, reason: params["reason"]) do
      json(conn, %{data: JSONHelpers.user(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
    end
  end

  def enable(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    with %{} = u <- Accounts.get_user(id),
         {:ok, updated} <- Admin.enable_user(admin.id, u, reason: params["reason"]) do
      json(conn, %{data: JSONHelpers.user(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
    end
  end

  def grant_admin(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    with %{} = u <- Accounts.get_user(id),
         {:ok, updated} <- Admin.grant_admin(admin.id, u, reason: params["reason"]) do
      json(conn, %{data: JSONHelpers.user(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
    end
  end

  def revoke_admin(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    case Accounts.get_user(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      u ->
        case Admin.revoke_admin(admin.id, u, reason: params["reason"]) do
          {:ok, updated} -> json(conn, %{data: JSONHelpers.user(updated)})
          {:error, :last_admin} ->
            conn |> put_status(422) |> json(%{error: "last_admin", message: "Cannot revoke the last admin."})
        end
    end
  end

  def impersonate(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)
    case Accounts.get_user(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      u when u.id == admin.id ->
        conn |> put_status(422) |> json(%{error: "cannot_impersonate_self"})

      u ->
        case Admin.impersonate(admin, u) do
          {:ok, token, target} -> json(conn, %{token: token, user: JSONHelpers.user(target), expires_in: 60 * 60})
          _ -> conn |> put_status(500) |> json(%{error: "unknown"})
        end
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
