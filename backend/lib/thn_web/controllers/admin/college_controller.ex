defmodule ThnWeb.Admin.CollegeController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Catalog.list_colleges(include_inactive: true, city_id: params["city_id"], q: params["q"])
    json(conn, %{data: Enum.map(list, &JSONHelpers.college/1)})
  end

  def show(conn, %{"id" => id}) do
    case Catalog.get_college(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> json(conn, %{data: JSONHelpers.college(c)})
    end
  end

  def create(conn, params) do
    case Catalog.create_college(params) do
      {:ok, c} -> conn |> put_status(201) |> json(%{data: JSONHelpers.college(c)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    with %{} = c <- Catalog.get_college(id),
         {:ok, updated} <- Catalog.update_college(c, Map.drop(params, ["id"])) do
      json(conn, %{data: JSONHelpers.college(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    case Catalog.get_college(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> Catalog.delete_college(c); json(conn, %{ok: true})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
