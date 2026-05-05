defmodule Payroll.Tax.ITDeclaration do
  use Ecto.Schema
  import Ecto.Changeset

  schema "it_declarations" do
    field :financial_year, :string
    field :regime, :string
    field :status, :string
    field :total_claimed, :decimal
    field :employee_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(it_declaration, attrs) do
    it_declaration
    |> cast(attrs, [:financial_year, :regime, :status, :total_claimed])
    |> validate_required([:financial_year, :regime, :status, :total_claimed])
  end
end
