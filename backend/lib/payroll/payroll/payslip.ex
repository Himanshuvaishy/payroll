defmodule Payroll.Payroll.Payslip do
  use Ecto.Schema
  import Ecto.Changeset

  schema "payslips" do
    field :gross, :decimal
    field :deductions, :decimal
    field :net, :decimal
    field :pdf_path, :string
    field :snapshot, :map

    belongs_to :pay_run, Payroll.Payroll.PayRun
    belongs_to :employee, Payroll.HR.Employee
    has_many :payslip_items, Payroll.Payroll.PayslipItem

    timestamps(type: :utc_datetime)
  end

  def changeset(payslip, attrs) do
    payslip
    |> cast(attrs, [:pay_run_id, :employee_id, :gross, :deductions, :net, :pdf_path, :snapshot])
    |> validate_required([:pay_run_id, :employee_id, :gross, :deductions, :net])
  end
end
