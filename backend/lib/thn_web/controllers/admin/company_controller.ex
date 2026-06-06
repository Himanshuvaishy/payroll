defmodule ThnWeb.Admin.CompanyController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Admin, Companies, AdminAudit}
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Admin.list_companies(status: params["status"], q: params["q"])

    json(conn, %{
      data:
        Enum.map(list, fn c ->
          JSONHelpers.company(c)
          |> Map.put(:job_count, c.job_count)
          |> Map.put(:applicant_count, c.applicant_count)
          |> Map.put(:team_count, c.team_count)
        end)
    })
  end

  def show(conn, %{"id" => id}) do
    case Admin.get_company_full(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      full ->
        json(conn, %{
          data: %{
            company: JSONHelpers.company(full.company),
            team: Enum.map(full.team, &JSONHelpers.employer_profile/1),
            members: Enum.map(full.members, &JSONHelpers.company_member/1),
            jobs: Enum.map(full.jobs, &JSONHelpers.job/1),
            applicant_count: full.applicant_count
          }
        })
    end
  end

  def create(conn, params) do
    admin = Guardian.Plug.current_resource(conn)

    case Companies.create_company(params) do
      {:ok, c} ->
        _ = AdminAudit.log(admin.id, "company.create", "company", target_id: c.id, after: %{name: c.name})
        conn |> put_status(201) |> json(%{data: JSONHelpers.company(c)})

      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)

    with %{} = c <- Companies.get_company(id),
         {:ok, updated} <- Companies.update_company(c, Map.drop(params, ["id"])) do
      _ = AdminAudit.log(admin.id, "company.update", "company", target_id: c.id)
      json(conn, %{data: JSONHelpers.company(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  # Soft-delete: sets status=deleted, hides from non-admin queries, reversible.
  def delete(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)

    case Companies.get_company(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      c ->
        {:ok, updated} = Admin.soft_delete_company(admin.id, c, reason: params["reason"])
        json(conn, %{data: JSONHelpers.company(updated)})
    end
  end

  def restore(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)

    case Companies.get_company(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      c ->
        {:ok, updated} = Admin.restore_company(admin.id, c, reason: params["reason"])
        json(conn, %{data: JSONHelpers.company(updated)})
    end
  end

  def verify(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)
    case Companies.get_company(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c ->
        {:ok, u} = Companies.verify_company(c)
        _ = AdminAudit.log(admin.id, "company.verify", "company", target_id: c.id)
        json(conn, %{data: JSONHelpers.company(u)})
    end
  end

  def suspend(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    case Companies.get_company(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c ->
        {:ok, u} = Admin.suspend_company(admin.id, c, reason: params["reason"])
        json(conn, %{data: JSONHelpers.company(u)})
    end
  end

  def approve(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)
    case Companies.get_company(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c ->
        {:ok, u} = Companies.update_company(c, %{approval_status: "approved", verified: true})
        _ = AdminAudit.log(admin.id, "company.approve", "company", target_id: c.id)
        json(conn, %{data: JSONHelpers.company(u)})
    end
  end

  def reject(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)
    case Companies.get_company(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c ->
        {:ok, u} = Companies.update_company(c, %{approval_status: "rejected"})
        _ = AdminAudit.log(admin.id, "company.reject", "company", target_id: c.id)
        json(conn, %{data: JSONHelpers.company(u)})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
