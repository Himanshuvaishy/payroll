defmodule ThnWeb.Employer.MemberController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Companies
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: [], permissions: [], membership_role: nil})

      %{company: company, membership_role: role} ->
        members = Companies.list_members(company.id)

        json(conn, %{
          data: Enum.map(members, &JSONHelpers.company_member/1),
          permissions: Companies.permissions_for(role),
          membership_role: role
        })
    end
  end

  def create(conn, %{"phone" => phone} = params) do
    role = params["membership_role"] || "admin"

    with %{company: company, membership_role: my_role} <- current_company(conn),
         true <- Companies.can?(my_role, :manage_team) || {:error, :forbidden},
         {:ok, member} <- Companies.invite_member(company.id, phone, role) do
      conn |> put_status(201) |> json(%{data: JSONHelpers.company_member(member)})
    else
      nil ->
        conn |> put_status(400) |> json(%{error: "no_company"})

      {:error, :forbidden} ->
        conn |> put_status(403) |> json(%{error: "forbidden"})

      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})

      false ->
        conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  def update(conn, %{"id" => id, "membership_role" => role}) do
    with %{company: company, membership_role: my_role} <- current_company(conn),
         true <- Companies.can?(my_role, :manage_team) || {:error, :forbidden},
         member <- Companies.get_member!(id),
         true <- member.company_id == company.id || {:error, :forbidden},
         {:ok, updated} <- Companies.update_member_role(member, role) do
      updated = Payroll.Repo.preload(updated, :user)
      json(conn, %{data: JSONHelpers.company_member(updated)})
    else
      {:error, :forbidden} ->
        conn |> put_status(403) |> json(%{error: "forbidden"})

      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})

      false ->
        conn |> put_status(403) |> json(%{error: "forbidden"})

      _ ->
        conn |> put_status(404) |> json(%{error: "not_found"})
    end
  end

  def delete(conn, %{"id" => id}) do
    with %{company: company, membership_role: my_role} <- current_company(conn),
         true <- Companies.can?(my_role, :manage_team) || {:error, :forbidden},
         member <- Companies.get_member!(id),
         true <- member.company_id == company.id || {:error, :forbidden},
         {:ok, _} <- Companies.remove_member(member) do
      json(conn, %{ok: true})
    else
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)
    Companies.primary_company_membership(user.id)
  end

  defp errors(cs) do
    case cs do
      %Ecto.Changeset{} -> Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
      _ -> %{}
    end
  end
end
