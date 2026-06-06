defmodule ThnWeb.CollegeController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Catalog.list_colleges(city_id: params["city_id"], q: params["q"])
    json(conn, %{data: Enum.map(list, &JSONHelpers.college/1)})
  end

  def show(conn, %{"slug" => slug}) do
    case Catalog.get_college_by_slug(slug) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> json(conn, %{data: JSONHelpers.college(c)})
    end
  end
end
