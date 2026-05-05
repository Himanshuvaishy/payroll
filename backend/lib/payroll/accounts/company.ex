defmodule Payroll.Accounts.Company do
  use Ecto.Schema
  import Ecto.Changeset

  schema "companies" do
    field :name, :string
    field :slug, :string
    field :pan, :string
    field :gstin, :string
    field :country, :string
    field :currency, :string
    field :active, :boolean, default: false

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(company, attrs) do
    company
    |> cast(attrs, [:name, :slug, :pan, :gstin, :country, :currency, :active])
    |> validate_required([:name, :slug, :pan, :gstin, :country, :currency, :active])
    |> unique_constraint(:slug)
  end
end
