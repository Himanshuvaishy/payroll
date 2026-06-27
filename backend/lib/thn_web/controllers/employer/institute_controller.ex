defmodule ThnWeb.Employer.InstituteController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Institutes
  alias Thn.Institutes.Institute
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = Institutes.list(q: params["q"], state: params["state"], city: params["city"], category: params["category"])
    json(conn, %{data: Enum.map(list, &JSONHelpers.institute/1), categories: Institutes.categories()})
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)

    case Institutes.create(params, user && user.id) do
      {:ok, inst} ->
        conn |> put_status(201) |> json(%{data: JSONHelpers.institute(inst)})

      {:error, {:duplicate, existing}} ->
        conn
        |> put_status(409)
        |> json(%{
          error: "duplicate_name",
          message: "An institute named \"#{existing.name}\" already exists.",
          existing: JSONHelpers.institute(existing)
        })

      {:error, cs} ->
        conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
    end
  end

  def update(conn, %{"id" => id} = params) do
    case Institutes.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      inst ->
        owner_or_admin(conn, inst, fn ->
          case Institutes.update(inst, params) do
            {:ok, updated} -> json(conn, %{data: JSONHelpers.institute(updated)})
            {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  @doc """
  POST /api/employer/institutes/import
  body: %{items: [%{name, address, city, state, phones, emails, comments}, ...]}

  Per item: insert if new, merge contacts into existing if a same-name row
  exists. Returns counts so the UI can show "12 added, 5 merged".
  """
  def import_bulk(conn, %{"items" => items}) when is_list(items) do
    user = Guardian.Plug.current_resource(conn)

    results =
      Enum.reduce(items, %{inserted: 0, merged: 0, errors: []}, fn raw, acc ->
        # Use the fuzzy matcher so "APCA - Academy of Pastry and Culinary
        # Arts" gets merged into the existing "APCA India - Academy of
        # Pastry & Culinary Arts" instead of becoming a new row.
        case Institutes.upsert_smart(raw, user && user.id) do
          {:ok, _inst, :inserted} -> %{acc | inserted: acc.inserted + 1}
          {:ok, _inst, :merged} -> %{acc | merged: acc.merged + 1}
          {:error, cs} -> %{acc | errors: acc.errors ++ [errors(cs)]}
        end
      end)

    json(conn, results)
  end

  def import_bulk(conn, _),
    do: conn |> put_status(400) |> json(%{error: "bad_request", message: "Expected items: []"})

  @doc """
  POST /api/employer/institutes/:id/merge
  body: %{into_id: "..."}

  Hand-merge two specific rows. The caller picks `keep` (the row whose
  name + id stay) and `drop` (the row whose contacts get moved into keep,
  then it's deleted). Used by the "Merge into…" UI button per row.
  """
  def merge_into(conn, %{"id" => drop_id, "into_id" => keep_id}) do
    with %Institute{} = drop <- Institutes.get(drop_id),
         %Institute{} = keep <- Institutes.get(keep_id) do
      # Merge deletes one row from the shared catalogue — only the creator
      # of the row being dropped (or an admin) may do this.
      owner_or_admin(conn, drop, fn ->
        case Institutes.merge_pair(keep, drop) do
          {:ok, updated} -> json(conn, %{data: JSONHelpers.institute(updated)})
          {:error, :same_row} -> conn |> put_status(422) |> json(%{error: "same_row"})
          {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
      end)
    else
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
    end
  end

  def merge_into(conn, _),
    do: conn |> put_status(400) |> json(%{error: "into_id required"})

  def delete(conn, %{"id" => id}) do
    case Institutes.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})
      inst ->
        owner_or_admin(conn, inst, fn ->
          {:ok, _} = Institutes.delete(inst)
          json(conn, %{ok: true})
        end)
    end
  end

  # Authorisation gate for institute mutations: only the user who created
  # the row OR an admin can edit / merge / delete. Rows with no recorded
  # creator (legacy seed data) are admin-only. Without this, any authenticated
  # employer could rewrite the entire shared catalogue used by every company.
  defp owner_or_admin(conn, %Institute{created_by_user_id: creator_id}, fun) do
    user = Guardian.Plug.current_resource(conn)
    cond do
      is_nil(user) ->
        conn |> put_status(401) |> json(%{error: "unauthenticated"})

      user.roles && "admin" in user.roles ->
        fun.()

      creator_id && creator_id == user.id ->
        fun.()

      true ->
        conn |> put_status(403) |> json(%{error: "forbidden",
          message: "Only the user who added this institute (or an admin) can change it."})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
