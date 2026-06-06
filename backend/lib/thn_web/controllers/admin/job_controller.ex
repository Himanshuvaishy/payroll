defmodule ThnWeb.Admin.JobController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Admin, Jobs, AdminAudit}
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Jobs.list_jobs(
      include_drafts: true,
      include_expired: true,
      include_deleted_companies: true,
      q: params["q"],
      city_id: params["city_id"],
      department_id: params["department_id"],
      company_id: params["company_id"],
      role_type: params["role_type"]
    )
    json(conn, %{data: Enum.map(list, &JSONHelpers.job/1)})
  end

  def show(conn, %{"id" => id}) do
    case Admin.get_job_full(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      full ->
        json(conn, %{
          data: %{
            job: JSONHelpers.job(full.job),
            applicants: Enum.map(full.applicants, &JSONHelpers.application/1)
          }
        })
    end
  end

  def update(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)

    with %{} = j <- Jobs.get_job(id),
         {:ok, updated} <- Jobs.update_job(j, Map.drop(params, ["id"])) do
      _ = AdminAudit.log(admin.id, "job.update", "job", target_id: j.id)
      json(conn, %{data: JSONHelpers.job(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)

    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      j ->
        Jobs.delete_job(j)
        _ = AdminAudit.log(admin.id, "job.delete", "job", target_id: j.id, before: %{title: j.title})
        json(conn, %{ok: true})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
