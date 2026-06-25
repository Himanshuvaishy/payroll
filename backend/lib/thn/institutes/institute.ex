defmodule Thn.Institutes.Institute do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_institutes" do
    field :name, :string
    field :address, :string
    field :city, :string
    field :state, :string
    field :phones, {:array, :string}, default: []
    field :emails, {:array, :string}, default: []
    field :comments, :string
    # "culinary" (hospitality / IHM — the original directory) or "engineering".
    # Drives the tabs on the Institutes page; defaults to culinary so all
    # pre-existing rows stay in the culinary tab.
    field :category, :string, default: "culinary"
    belongs_to :created_by, User, foreign_key: :created_by_user_id
    timestamps(type: :utc_datetime)
  end

  def changeset(institute, attrs) do
    institute
    |> cast(attrs, [:name, :address, :city, :state, :phones, :emails, :comments, :category, :created_by_user_id])
    |> validate_required([:name])
    |> update_change(:name, &String.trim/1)
    |> update_change(:phones, &dedupe_trim/1)
    |> update_change(:emails, &dedupe_trim/1)
    |> unique_constraint(:name, name: :institutes_name_lower_idx, message: "already exists")
  end

  defp dedupe_trim(nil), do: []
  defp dedupe_trim(list) when is_list(list) do
    list
    |> Enum.map(&String.trim/1)
    |> Enum.reject(&(&1 == ""))
    |> Enum.uniq()
  end
  defp dedupe_trim(_), do: []
end
