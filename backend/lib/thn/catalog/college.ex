defmodule Thn.Catalog.College do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Catalog.City

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_colleges" do
    field :name, :string
    field :slug, :string
    field :address, :string
    field :website_url, :string
    field :logo_url, :string
    field :verified, :boolean, default: false
    field :active, :boolean, default: true
    belongs_to :city, City
    timestamps(type: :utc_datetime)
  end

  def changeset(college, attrs) do
    college
    |> cast(attrs, [:name, :slug, :address, :website_url, :logo_url, :verified, :active, :city_id])
    |> validate_required([:name])
    |> maybe_generate_slug()
    |> unique_constraint(:slug)
  end

  defp maybe_generate_slug(cs) do
    case {get_field(cs, :slug), get_field(cs, :name)} do
      {nil, name} when is_binary(name) -> put_change(cs, :slug, Slug.slugify(name))
      _ -> cs
    end
  end
end
