defmodule Thn.Catalog.City do
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_cities" do
    field :name, :string
    field :slug, :string
    field :state, :string
    field :image_url, :string
    field :position, :integer, default: 0
    field :active, :boolean, default: true
    timestamps(type: :utc_datetime)
  end

  def changeset(city, attrs) do
    city
    |> cast(attrs, [:name, :slug, :state, :image_url, :position, :active])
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
