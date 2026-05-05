defmodule Payroll.Payroll.PayComponent do
  use Ecto.Schema
  import Ecto.Changeset

  schema "pay_components" do
    field :code, :string
    field :label, :string
    field :kind, :string
    field :amount, :decimal
    field :taxable, :boolean, default: false
    field :salary_structure_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(pay_component, attrs) do
    pay_component
    |> cast(attrs, [:code, :label, :kind, :amount, :taxable])
    |> validate_required([:code, :label, :kind, :amount, :taxable])
  end
end
