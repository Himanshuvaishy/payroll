defmodule ThnWeb.Candidate.ExperienceController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Candidates
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)
    list = Candidates.list_experiences(profile.id)
    json(conn, %{data: Enum.map(list, &JSONHelpers.experience/1)})
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)
    attrs = Map.put(params, "candidate_profile_id", profile.id)

    case Candidates.create_experience(attrs) do
      {:ok, e} -> conn |> put_status(201) |> json(%{data: JSONHelpers.experience(e)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def show(conn, %{"id" => id}) do
    user = Guardian.Plug.current_resource(conn)
    case Candidates.get_experience(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      e -> ensure_owner(e, user) |> render_or_403(conn, &JSONHelpers.experience/1)
    end
  end

  def update(conn, %{"id" => id} = params) do
    user = Guardian.Plug.current_resource(conn)
    case Candidates.get_experience(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      e ->
        case ensure_owner(e, user) do
          {:ok, e} ->
            case Candidates.update_experience(e, Map.drop(params, ["id"])) do
              {:ok, updated} -> json(conn, %{data: JSONHelpers.experience(updated)})
              {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
            end

          :forbidden ->
            conn |> put_status(403) |> json(%{error: "forbidden"})
        end
    end
  end

  def delete(conn, %{"id" => id}) do
    user = Guardian.Plug.current_resource(conn)
    case Candidates.get_experience(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      e ->
        case ensure_owner(e, user) do
          {:ok, e} ->
            Candidates.delete_experience(e)
            json(conn, %{ok: true})

          :forbidden ->
            conn |> put_status(403) |> json(%{error: "forbidden"})
        end
    end
  end

  defp ensure_owner(e, user) do
    {:ok, profile} = Candidates.get_or_create_profile(user.id)
    if e.candidate_profile_id == profile.id, do: {:ok, e}, else: :forbidden
  end

  defp render_or_403({:ok, e}, conn, mapper), do: json(conn, %{data: mapper.(e)})
  defp render_or_403(:forbidden, conn, _), do: conn |> put_status(403) |> json(%{error: "forbidden"})

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
