defmodule Payroll.Tax.DeclarationItem do
  use Ecto.Schema
  import Ecto.Changeset

  schema "declaration_items" do
    field :section, :string
    field :label, :string
    field :amount, :decimal
    field :proof_path, :string

    belongs_to :it_declaration, Payroll.Tax.ITDeclaration

    timestamps(type: :utc_datetime)
  end

  def changeset(item, attrs) do
    item
    |> cast(attrs, [:it_declaration_id, :section, :label, :amount, :proof_path])
    |> validate_required([:it_declaration_id, :section, :label, :amount])
  end
end
