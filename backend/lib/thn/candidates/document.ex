defmodule Thn.Candidates.Document do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @types ~w(resume cover_letter portfolio certificate transcript other)

  schema "thn_candidate_documents" do
    field :name, :string
    field :doc_type, :string, default: "resume"
    field :url, :string
    belongs_to :user, User
    timestamps(type: :utc_datetime)
  end

  def types, do: @types

  def changeset(d, attrs) do
    d
    |> cast(attrs, [:name, :doc_type, :url, :user_id])
    |> validate_required([:name, :doc_type, :url, :user_id])
    |> validate_length(:name, max: 100)
    |> validate_inclusion(:doc_type, @types)
  end
end
