defmodule Payroll.Payroll.PayComponent do
  use Ecto.Schema
  import Ecto.Changeset

  schema "pay_components" do
    field :code, :string
    field :label, :string
    field :kind, :string
    field :amount, :decimal
    field :taxable, :boolean, default: true

    belongs_to :salary_structure, Payroll.Payroll.SalaryStructure

    timestamps(type: :utc_datetime)
  end

  def changeset(component, attrs) do
    component
    |> cast(attrs, [:salary_structure_id, :code, :label, :kind, :amount, :taxable])
    |> validate_required([:salary_structure_id, :code, :label, :kind, :amount])
    |> validate_inclusion(:kind, ~w(earning deduction))
  end
end
