defmodule ThnWeb.Employer.ApplicantController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Applications, Companies, Candidates}
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        list = Applications.list_for_company(company.id, status: params["status"], job_id: params["job_id"])
        json(conn, %{data: Enum.map(list, &JSONHelpers.application/1)})
    end
  end

  @doc """
  GET /api/employer/applicants/database
  Returns one row per unique candidate (de-duped by email, falling back to
  phone for emailless accounts), with every application that candidate has
  submitted to any of this employer's jobs.
  """
  def database(conn, _params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        groups = Applications.database_for_company(company.id)

        json(conn, %{
          data:
            Enum.map(groups, fn g ->
              %{
                candidate: JSONHelpers.user(g.candidate),
                total: g.total,
                latest_applied_at: g.latest_applied_at,
                applications: Enum.map(g.applications, &JSONHelpers.application/1)
              }
            end)
        })
    end
  end

  def show(conn, %{"id" => id}) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          {:ok, a} = Applications.mark_seen(a)
          a = Applications.get(a.id)
          profile = Candidates.get_profile_by_user(a.candidate_user_id)
          json(conn, %{
            data: JSONHelpers.application(a),
            candidate_profile: JSONHelpers.candidate_profile(profile)
          })
        end)
    end
  end

  def update_note(conn, %{"id" => id} = params) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          # Optimistic lock — caller passes the `updated_at` value they saw
          # when they opened the editor. If someone else has saved notes
          # since, the request is rejected with the current state so the
          # caller can refresh and decide rather than silently overwriting.
          result =
            Applications.update_notes(a, params["notes"],
              expected_updated_at: params["expected_updated_at"] || :skip
            )

          case result do
            {:ok, updated} ->
              json(conn, %{data: JSONHelpers.application(updated)})

            {:error, :stale, current} ->
              conn
              |> put_status(409)
              |> json(%{
                error: "stale",
                message: "Someone else updated this note. Reload to see the latest version.",
                current: JSONHelpers.application(current)
              })

            {:error, cs} ->
              conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  def update_status(conn, %{"id" => id, "status" => status}) do
    user = Guardian.Plug.current_resource(conn)

    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          case Applications.update_status(a, status, user.id) do
            {:ok, updated} -> json(conn, %{data: JSONHelpers.application(updated)})
            {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)
    case Companies.get_employer_profile_for_user(user.id) do
      nil -> nil
      ep -> ep.company
    end
  end

  defp guard(conn, a, fun) do
    case current_company(conn) do
      %{id: cid} ->
        if a.job.company_id == cid, do: fun.(), else: conn |> put_status(403) |> json(%{error: "forbidden"})

      _ ->
        conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
