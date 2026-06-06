defmodule Thn.Companies.WaTemplate do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Companies.Company

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_company_wa_templates" do
    field :key, :string
    field :title, :string
    field :body, :string
    belongs_to :company, Company
    timestamps(type: :utc_datetime)
  end

  def changeset(t, attrs) do
    t
    |> cast(attrs, [:key, :title, :body, :company_id])
    |> validate_required([:key, :title, :body, :company_id])
    |> validate_length(:key, max: 60)
    |> validate_length(:title, max: 100)
    |> validate_length(:body, max: 2000)
    |> unique_constraint([:company_id, :key])
  end
end
