defmodule ThnWeb.Admin.ApplicationController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Admin, Applications, Candidates}
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    {from, to} = parse_range(params["from"], params["to"])

    list = Admin.list_applications(
      company_id: params["company_id"],
      job_id: params["job_id"],
      status: params["status"],
      from: from,
      to: to
    )

    json(conn, %{data: Enum.map(list, &JSONHelpers.application/1)})
  end

  def show(conn, %{"id" => id}) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        profile = Candidates.get_profile_by_user(a.candidate_user_id)

        json(conn, %{
          data: JSONHelpers.application(a),
          candidate_profile: JSONHelpers.candidate_profile(profile)
        })
    end
  end

  @doc "PUT /api/admin/applications/:id/note body: %{notes, expected_updated_at?}"
  def update_note(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})
      a ->
        result =
          Applications.update_notes(a, params["notes"],
            expected_updated_at: params["expected_updated_at"] || :skip
          )

        case result do
          {:ok, updated} ->
            _ = Thn.AdminAudit.log(admin.id, "application.note", "application", target_id: a.id,
              before: %{notes: a.notes}, after: %{notes: params["notes"]})
            json(conn, %{data: JSONHelpers.application(updated)})

          {:error, :stale, current} ->
            conn |> put_status(409) |> json(%{
              error: "stale",
              message: "Someone else updated this note. Reload to see the latest version.",
              current: JSONHelpers.application(current)
            })

          {:error, cs} ->
            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  @doc "PUT /api/admin/applications/:id/status body: %{status}"
  def update_status(conn, %{"id" => id, "status" => status}) do
    admin = Guardian.Plug.current_resource(conn)

    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        case Applications.update_status(a, status, admin.id) do
          {:ok, updated} ->
            _ = Thn.AdminAudit.log(admin.id, "application.status", "application",
              target_id: a.id, before: %{status: a.status}, after: %{status: status}
            )
            json(conn, %{data: JSONHelpers.application(updated)})

          {:error, cs} ->
            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  @doc """
  POST /api/admin/applications/bulk
  body: %{ids: [...], action: "shortlist"|"reject"|"interview"|"hired"|..., reason?: ""}
  """
  def bulk(conn, %{"ids" => ids, "action" => status} = params) when is_list(ids) do
    admin = Guardian.Plug.current_resource(conn)

    case Admin.bulk_update_application_status(admin.id, ids, status, reason: params["reason"]) do
      {:ok, n} -> json(conn, %{updated: n})
      _ -> conn |> put_status(422) |> json(%{error: "bulk_failed"})
    end
  end

  def bulk(conn, _),
    do: conn |> put_status(400) |> json(%{error: "expected ids: [], action: ''"})

  defp parse_range(from, to) do
    {parse_dt(from), parse_dt(to)}
  end

  defp parse_dt(nil), do: nil
  defp parse_dt(""), do: nil
  defp parse_dt(s) when is_binary(s) do
    case DateTime.from_iso8601(s) do
      {:ok, dt, _} -> dt
      _ ->
        case Date.from_iso8601(s) do
          {:ok, d} -> DateTime.new!(d, ~T[00:00:00], "Etc/UTC")
          _ -> nil
        end
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
