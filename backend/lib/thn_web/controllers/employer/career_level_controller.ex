defmodule ThnWeb.Employer.CareerLevelController do
  @moduledoc """
  CRUD for the editable Career & Salary Guide (kitchen/culinary salary
  ladder). Mounted under /api/ats/employer/career-levels. Auth-gated by
  the employer pipeline (Guardian) — any signed-in employer can maintain
  the shared reference chart, mirroring Institutes. Per Himanshu 2026-06-26.
  """
  use Phoenix.Controller, formats: [:json]

  alias Thn.CareerGuide
  alias Thn.CareerGuide.Level

  def index(conn, _params) do
    json(conn, %{data: Enum.map(CareerGuide.list(), &serialize/1)})
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)

    case CareerGuide.create(params, user && user.id) do
      {:ok, lvl} -> conn |> put_status(201) |> json(%{data: serialize(lvl)})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    case CareerGuide.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      %Level{} = lvl ->
        case CareerGuide.update(lvl, Map.delete(params, "id")) do
          {:ok, updated} -> json(conn, %{data: serialize(updated)})
          {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  def delete(conn, %{"id" => id}) do
    case CareerGuide.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      %Level{} = lvl ->
        {:ok, _} = CareerGuide.delete(lvl)
        json(conn, %{ok: true})
    end
  end

  defp serialize(%Level{} = l) do
    %{
      id: l.id,
      position: l.position,
      title: l.title,
      abbr: l.abbr,
      salary: l.salary,
      experience: l.experience
    }
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
