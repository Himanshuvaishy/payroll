defmodule Thn.CareerGuide.Level do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_career_levels" do
    field :position, :integer, default: 0
    field :title, :string
    field :abbr, :string
    field :salary, :string
    field :experience, :string
    belongs_to :created_by, User, foreign_key: :created_by_user_id
    timestamps(type: :utc_datetime)
  end

  def changeset(level, attrs) do
    level
    |> cast(attrs, [:position, :title, :abbr, :salary, :experience, :created_by_user_id])
    |> validate_required([:title])
    |> update_change(:title, &String.trim/1)
    |> update_change(:abbr, &trim_or_nil/1)
    |> update_change(:salary, &trim_or_nil/1)
    |> update_change(:experience, &trim_or_nil/1)
  end

  defp trim_or_nil(s) when is_binary(s) do
    case String.trim(s) do
      "" -> nil
      t -> t
    end
  end

  defp trim_or_nil(s), do: s
end
