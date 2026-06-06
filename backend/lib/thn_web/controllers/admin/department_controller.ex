defmodule ThnWeb.Admin.DepartmentController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Catalog
  alias ThnWeb.JSONHelpers

  def index(conn, _), do: json(conn, %{data: Catalog.list_departments(include_inactive: true) |> Enum.map(&JSONHelpers.department/1)})

  def show(conn, %{"id" => id}) do
    case Catalog.get_department(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      d -> json(conn, %{data: JSONHelpers.department(d)})
    end
  end

  def create(conn, params) do
    case Catalog.create_department(params) do
      {:ok, d} -> conn |> put_status(201) |> json(%{data: JSONHelpers.department(d)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    with %{} = d <- Catalog.get_department(id),
         {:ok, updated} <- Catalog.update_department(d, Map.drop(params, ["id"])) do
      json(conn, %{data: JSONHelpers.department(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def delete(conn, %{"id" => id}) do
    case Catalog.get_department(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      d -> Catalog.delete_department(d); json(conn, %{ok: true})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
