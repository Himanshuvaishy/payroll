defmodule Payroll.Payroll.PayslipItem do
  use Ecto.Schema
  import Ecto.Changeset

  schema "payslip_items" do
    field :code, :string
    field :label, :string
    field :kind, :string
    field :amount, :decimal

    belongs_to :payslip, Payroll.Payroll.Payslip

    timestamps(type: :utc_datetime)
  end

  def changeset(item, attrs) do
    item
    |> cast(attrs, [:payslip_id, :code, :label, :kind, :amount])
    |> validate_required([:payslip_id, :code, :label, :kind, :amount])
  end
end
