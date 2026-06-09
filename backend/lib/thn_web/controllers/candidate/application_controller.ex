defmodule ThnWeb.Candidate.ApplicationController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Applications, Candidates}
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    user = Guardian.Plug.current_resource(conn)
    list = Applications.list_for_candidate(user.id)
    json(conn, %{data: Enum.map(list, &JSONHelpers.application/1)})
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)

    # 2026-06-09 — manager reversed the auto-blacklist rule. Trial
    # no-shows can re-apply; the admin sees the prior history on the
    # applicant detail page and decides whether to give them another
    # trial. The `blacklisted` field stays on the schema for an
    # eventual manual-blacklist flow (not wired up yet) so we don't
    # gate on it here.
    {:ok, profile} = Candidates.get_or_create_profile(user.id)

    attrs = %{
      user_id: user.id,
      job_id: params["job_id"],
      cover_letter: params["cover_letter"],
      resume_url: params["resume_url"] || profile.resume_url,
      answers: params["answers"] || []
    }

    case Applications.apply_to_job(attrs) do
      {:ok, a} -> conn |> put_status(201) |> json(%{data: JSONHelpers.application(a)})
      {:error, :job_not_found} -> conn |> put_status(404) |> json(%{error: "job_not_found"})
      {:error, :job_not_open} -> conn |> put_status(400) |> json(%{error: "job_not_open"})
      {:error, :missing_required_answer} ->
        conn |> put_status(422) |> json(%{error: "missing_required_answer"})

      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def show(conn, %{"id" => id}) do
    user = Guardian.Plug.current_resource(conn)
    case Applications.get(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      %{candidate_user_id: cid} = a when cid == user.id -> json(conn, %{data: JSONHelpers.application(a)})
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  # DELETE route mapped to :withdraw via router action
  def withdraw(conn, %{"id" => id}), do: do_withdraw(conn, id)
  def delete(conn, %{"id" => id}), do: do_withdraw(conn, id)

  defp do_withdraw(conn, id) do
    user = Guardian.Plug.current_resource(conn)
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      %{candidate_user_id: cid} = a when cid == user.id ->
        case Applications.withdraw(a) do
          {:ok, updated} -> json(conn, %{data: JSONHelpers.application(updated)})
          {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end

      _ ->
        conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
