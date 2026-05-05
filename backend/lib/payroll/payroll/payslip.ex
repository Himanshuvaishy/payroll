defmodule Payroll.Payroll.Payslip do
  use Ecto.Schema
  import Ecto.Changeset

  schema "payslips" do
    field :gross, :decimal
    field :deductions, :decimal
    field :net, :decimal
    field :pdf_path, :string
    field :snapshot, :map
    field :pay_run_id, :id
    field :employee_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(payslip, attrs) do
    payslip
    |> cast(attrs, [:gross, :deductions, :net, :pdf_path, :snapshot])
    |> validate_required([:gross, :deductions, :net, :pdf_path])
  end
end
