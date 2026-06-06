defmodule ThnWeb.Employer.InterviewController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Interviews, Applications, Companies}
  alias Thn.Interviews.Interview
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        list =
          Interviews.list_for_company(company.id,
            from: parse_dt(params["from"]),
            to: parse_dt(params["to"]),
            upcoming: params["upcoming"],
            status: params["status"]
          )

        json(conn, %{data: Enum.map(list, &JSONHelpers.interview/1)})
    end
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)

    with %{} = company <- current_company(conn),
         app_id when is_binary(app_id) <- params["application_id"],
         %{} = app <- Applications.get(app_id),
         true <- app.job && app.job.company_id == company.id do
      case Interviews.create(params, user.id) do
        {:ok, iv} -> conn |> put_status(201) |> json(%{data: JSONHelpers.interview(iv)})
        {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
      end
    else
      nil -> conn |> put_status(404) |> json(%{error: "application_not_found"})
      false -> conn |> put_status(403) |> json(%{error: "forbidden"})
      _ -> conn |> put_status(400) |> json(%{error: "bad_request"})
    end
  end

  def update(conn, %{"id" => id} = params) do
    case Interviews.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      iv ->
        guard(conn, iv, fn ->
          case Interviews.update(iv, params) do
            {:ok, updated} -> json(conn, %{data: JSONHelpers.interview(updated)})
            {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  def delete(conn, %{"id" => id}) do
    case Interviews.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      iv ->
        guard(conn, iv, fn ->
          {:ok, _} = Interviews.delete(iv)
          json(conn, %{ok: true})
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

  defp guard(conn, %Interview{} = iv, fun) do
    case current_company(conn) do
      %{id: cid} ->
        if Interviews.belongs_to_company?(iv, cid), do: fun.(), else: conn |> put_status(403) |> json(%{error: "forbidden"})

      _ ->
        conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp parse_dt(nil), do: nil
  defp parse_dt(""), do: nil
  defp parse_dt(s) when is_binary(s) do
    case DateTime.from_iso8601(s) do
      {:ok, dt, _} -> DateTime.truncate(dt, :second)
      _ -> nil
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
