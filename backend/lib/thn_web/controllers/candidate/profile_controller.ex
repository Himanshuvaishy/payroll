defmodule ThnWeb.Candidate.ProfileController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Candidates, Uploads}
  alias ThnWeb.JSONHelpers

  def show(conn, _params) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)
    json(conn, %{data: JSONHelpers.candidate_profile(profile)})
  end

  def update(conn, params) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)

    case Candidates.update_profile(profile, sanitize(params)) do
      {:ok, p} -> json(conn, %{data: JSONHelpers.candidate_profile(p)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def upload_resume(conn, %{"file" => upload}) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)

    case Uploads.save_resume(upload, user.id) do
      {:ok, url} ->
        {:ok, _} = Candidates.update_resume(profile, url)
        json(conn, %{url: url})

      {:error, reason} ->
        conn |> put_status(400) |> json(%{error: to_string(reason)})
    end
  end

  def upload_resume(conn, _), do: conn |> put_status(400) |> json(%{error: "missing_file"})

  def upload_picture(conn, %{"file" => upload}) do
    user = Guardian.Plug.current_resource(conn)
    {:ok, profile} = Candidates.get_or_create_profile(user.id)

    case Uploads.save_picture(upload, user.id) do
      {:ok, url} ->
        {:ok, _} = Candidates.update_picture(profile, url)
        json(conn, %{url: url})

      {:error, reason} ->
        conn |> put_status(400) |> json(%{error: to_string(reason)})
    end
  end

  def upload_picture(conn, _), do: conn |> put_status(400) |> json(%{error: "missing_file"})

  defp sanitize(params) do
    Map.take(params, [
      "headline",
      "bio",
      "dob",
      "gender",
      "years_experience",
      "expected_salary_min",
      "expected_salary_max",
      "available_from",
      "languages",
      "skills",
      "status",
      "college_id",
      "college_other",
      "location_city_id",
      "location_city_other"
    ])
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
