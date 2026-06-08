defmodule ThnWeb.Employer.CatalogController do
  @moduledoc """
  Employer-side create endpoints for the catalog tables (cities +
  departments). The admin already has full CRUD on /admin/cities and
  /admin/departments; this surface gives employers the narrow ability
  to ADD a new row when they pick "Other…" on the job form, so HR
  isn't blocked waiting for a platform admin to seed a new value.

  Idempotent by slug — if a row with the slugified name already exists
  we return that instead of inserting a duplicate. Lets a frontend
  fire-and-forget without checking the list first.

  No update / delete from this surface — that stays admin-only so
  employers can't silently rename or break shared catalog rows.
  """
  use Phoenix.Controller, formats: [:json]

  alias Thn.Catalog.{City, Department}
  alias Payroll.Repo

  def create_city(conn, %{"name" => name} = params) when is_binary(name) and name != "" do
    upsert(conn, City, %{
      "name" => String.trim(name),
      "state" => params["state"],
      "position" => 999,
      "active" => true
    })
  end

  def create_city(conn, _), do: missing_name(conn)

  def create_department(conn, %{"name" => name} = params) when is_binary(name) and name != "" do
    upsert(conn, Department, %{
      "name" => String.trim(name),
      "icon_emoji" => params["icon_emoji"],
      "position" => 999,
      "active" => true
    })
  end

  def create_department(conn, _), do: missing_name(conn)

  defp upsert(conn, schema, attrs) do
    # Slug.slugify is called inside the changeset, so we replicate it
    # here just to look up an existing row before attempting insert.
    slug = Slug.slugify(attrs["name"])

    case Repo.get_by(schema, slug: slug) do
      %{} = existing ->
        # Already exists — return it idempotently so the frontend
        # gets the same shape whether it triggered the create or
        # another tab/admin had already added it.
        json(conn, %{data: render_row(existing)})

      nil ->
        case %{__struct__: schema} |> schema.changeset(attrs) |> Repo.insert() do
          {:ok, row} ->
            json(conn, %{data: render_row(row)})

          {:error, %Ecto.Changeset{} = cs} ->
            conn
            |> put_status(422)
            |> json(%{errors: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)})
        end
    end
  end

  defp render_row(%City{} = c), do: %{id: c.id, name: c.name, slug: c.slug, state: c.state}
  defp render_row(%Department{} = d), do: %{id: d.id, name: d.name, slug: d.slug, icon_emoji: d.icon_emoji}

  defp missing_name(conn) do
    conn
    |> put_status(:unprocessable_entity)
    |> json(%{error: "name_required"})
  end
end
