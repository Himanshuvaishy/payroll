defmodule Thn.Catalog.Department do
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_departments" do
    field :name, :string
    field :slug, :string
    field :icon_emoji, :string
    field :description, :string
    field :position, :integer, default: 0
    field :active, :boolean, default: true
    timestamps(type: :utc_datetime)
  end

  def changeset(dept, attrs) do
    dept
    |> cast(attrs, [:name, :slug, :icon_emoji, :description, :position, :active])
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
