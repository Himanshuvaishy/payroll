defmodule ThnWeb.CityController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    json(conn, %{data: Catalog.list_cities() |> Enum.map(&JSONHelpers.city/1)})
  end

  def show(conn, %{"slug" => slug}) do
    case Catalog.get_city_by_slug(slug) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      city -> json(conn, %{data: JSONHelpers.city(city)})
    end
  end
end
