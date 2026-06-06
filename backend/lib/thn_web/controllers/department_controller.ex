defmodule ThnWeb.DepartmentController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    json(conn, %{data: Catalog.list_departments() |> Enum.map(&JSONHelpers.department/1)})
  end

  def show(conn, %{"slug" => slug}) do
    case Catalog.get_department_by_slug(slug) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      d -> json(conn, %{data: JSONHelpers.department(d)})
    end
  end
end
