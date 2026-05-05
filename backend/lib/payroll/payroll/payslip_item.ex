defmodule Payroll.Payroll.PayslipItem do
  use Ecto.Schema
  import Ecto.Changeset

  schema "payslip_items" do
    field :code, :string
    field :label, :string
    field :kind, :string
    field :amount, :decimal
    field :payslip_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(payslip_item, attrs) do
    payslip_item
    |> cast(attrs, [:code, :label, :kind, :amount])
    |> validate_required([:code, :label, :kind, :amount])
  end
end
