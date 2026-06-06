defmodule Thn.Catalog do
  @moduledoc "Cities, departments, colleges — taxonomy & SEO landing data."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Catalog.{City, Department, College}

  # ── Cities ──────────────────────────────────────────────
  def list_cities(opts \\ []) do
    City
    |> maybe_active(opts)
    |> order_by([c], [c.position, c.name])
    |> Repo.all()
  end

  def get_city(id), do: Repo.get(City, id)
  def get_city_by_slug(slug), do: Repo.get_by(City, slug: slug)

  def create_city(attrs), do: %City{} |> City.changeset(attrs) |> Repo.insert()
  def update_city(%City{} = c, attrs), do: c |> City.changeset(attrs) |> Repo.update()
  def delete_city(%City{} = c), do: Repo.delete(c)

  # ── Departments ─────────────────────────────────────────
  def list_departments(opts \\ []) do
    Department
    |> maybe_active(opts)
    |> order_by([d], [d.position, d.name])
    |> Repo.all()
  end

  def get_department(id), do: Repo.get(Department, id)
  def get_department_by_slug(slug), do: Repo.get_by(Department, slug: slug)

  def create_department(attrs), do: %Department{} |> Department.changeset(attrs) |> Repo.insert()
  def update_department(%Department{} = d, attrs), do: d |> Department.changeset(attrs) |> Repo.update()
  def delete_department(%Department{} = d), do: Repo.delete(d)

  # ── Colleges ────────────────────────────────────────────
  def list_colleges(opts \\ []) do
    College
    |> maybe_active(opts)
    |> maybe_filter_city(opts[:city_id])
    |> maybe_search(opts[:q])
    |> preload(:city)
    |> order_by([c], [desc: c.verified, asc: c.name])
    |> Repo.all()
  end

  def get_college(id), do: Repo.get(College, id) |> Repo.preload(:city)
  def get_college_by_slug(slug), do: Repo.get_by(College, slug: slug) |> Repo.preload(:city)

  def create_college(attrs), do: %College{} |> College.changeset(attrs) |> Repo.insert()
  def update_college(%College{} = c, attrs), do: c |> College.changeset(attrs) |> Repo.update()
  def delete_college(%College{} = c), do: Repo.delete(c)

  # ── helpers ─────────────────────────────────────────────
  defp maybe_active(q, opts) do
    if Keyword.get(opts, :include_inactive, false), do: q, else: where(q, [r], r.active == true)
  end

  defp maybe_filter_city(q, nil), do: q
  defp maybe_filter_city(q, city_id), do: where(q, [c], c.city_id == ^city_id)

  defp maybe_search(q, nil), do: q
  defp maybe_search(q, ""), do: q

  defp maybe_search(q, term) do
    like = "%#{term}%"
    where(q, [c], ilike(c.name, ^like))
  end
end
