defmodule ThnWeb.Admin.InstituteController do
  @moduledoc "Admin twin of ThnWeb.Employer.InstituteController."
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Institutes, AdminAudit}
  alias Thn.Institutes.Institute
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Institutes.list(q: params["q"], state: params["state"], city: params["city"])
    json(conn, %{data: Enum.map(list, &JSONHelpers.institute/1)})
  end

  def create(conn, params) do
    admin = Guardian.Plug.current_resource(conn)

    case Institutes.create(params, admin && admin.id) do
      {:ok, inst} ->
        _ = AdminAudit.log(admin.id, "institute.create", "institute", target_id: inst.id, after: %{name: inst.name})
        conn |> put_status(201) |> json(%{data: JSONHelpers.institute(inst)})

      {:error, {:duplicate, existing}} ->
        conn |> put_status(409) |> json(%{
          error: "duplicate_name",
          message: "An institute named \"#{existing.name}\" already exists.",
          existing: JSONHelpers.institute(existing)
        })

      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    admin = Guardian.Plug.current_resource(conn)
    case Institutes.get(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      inst ->
        case Institutes.update(inst, params) do
          {:ok, updated} ->
            _ = AdminAudit.log(admin.id, "institute.update", "institute", target_id: inst.id)
            json(conn, %{data: JSONHelpers.institute(updated)})

          {:error, cs} ->
            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  def delete(conn, %{"id" => id}) do
    admin = Guardian.Plug.current_resource(conn)
    case Institutes.get(id) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      inst ->
        {:ok, _} = Institutes.delete(inst)
        _ = AdminAudit.log(admin.id, "institute.delete", "institute", target_id: inst.id, before: %{name: inst.name})
        json(conn, %{ok: true})
    end
  end

  def import_bulk(conn, %{"items" => items}) when is_list(items) do
    admin = Guardian.Plug.current_resource(conn)
    results =
      Enum.reduce(items, %{inserted: 0, merged: 0, errors: []}, fn raw, acc ->
        case Institutes.upsert_smart(raw, admin && admin.id) do
          {:ok, _, :inserted} -> %{acc | inserted: acc.inserted + 1}
          {:ok, _, :merged} -> %{acc | merged: acc.merged + 1}
          {:error, cs} -> %{acc | errors: acc.errors ++ [errors(cs)]}
        end
      end)
    _ = AdminAudit.log(admin.id, "institute.import", "institute", after: results)
    json(conn, results)
  end

  def import_bulk(conn, _),
    do: conn |> put_status(400) |> json(%{error: "bad_request"})

  def merge_into(conn, %{"id" => drop_id, "into_id" => keep_id}) do
    admin = Guardian.Plug.current_resource(conn)
    with %Institute{} = drop <- Institutes.get(drop_id),
         %Institute{} = keep <- Institutes.get(keep_id),
         {:ok, updated} <- Institutes.merge_pair(keep, drop) do
      _ = AdminAudit.log(admin.id, "institute.merge", "institute",
        target_id: keep.id,
        before: %{drop_name: drop.name, keep_name: keep.name},
        after: %{name: updated.name}
      )
      json(conn, %{data: JSONHelpers.institute(updated)})
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      {:error, :same_row} -> conn |> put_status(422) |> json(%{error: "same_row"})
      {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def merge_into(conn, _), do: conn |> put_status(400) |> json(%{error: "into_id required"})

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
