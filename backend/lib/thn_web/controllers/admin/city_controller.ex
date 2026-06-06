defmodule ThnWeb.Admin.CityController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, _), do: json(conn, %{data: Catalog.list_cities(include_inactive: true) |> Enum.map(&JSONHelpers.city/1)})

  def show(conn, %{"id" => id}) do
    case Catalog.get_city(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> json(conn, %{data: JSONHelpers.city(c)})
    end
  end

  def create(conn, params) do
    case Catalog.create_city(params) do
      {:ok, c} -> conn |> put_status(201) |> json(%{data: JSONHelpers.city(c)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    with %{} = c <- Catalog.get_city(id),
         {:ok, updated} <- Catalog.update_city(c, Map.drop(params, ["id"])) do
      json(conn, %{data: JSONHelpers.city(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    case Catalog.get_city(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> Catalog.delete_city(c); json(conn, %{ok: true})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
