defmodule Payroll.Tax.DeclarationItem do
  use Ecto.Schema
  import Ecto.Changeset

  schema "declaration_items" do
    field :section, :string
    field :label, :string
    field :amount, :decimal
    field :proof_path, :string
    field :it_declaration_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(declaration_item, attrs) do
    declaration_item
    |> cast(attrs, [:section, :label, :amount, :proof_path])
    |> validate_required([:section, :label, :amount, :proof_path])
  end
end
