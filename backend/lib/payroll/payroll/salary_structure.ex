defmodule Payroll.Payroll.SalaryStructure do
  use Ecto.Schema
  import Ecto.Changeset

  schema "salary_structures" do
    field :effective_from, :date
    field :ctc_annual, :decimal
    field :currency, :string, default: "INR"

    belongs_to :employee, Payroll.HR.Employee
    has_many :pay_components, Payroll.Payroll.PayComponent

    timestamps(type: :utc_datetime)
  end

  def changeset(struct, attrs) do
    struct
    |> cast(attrs, [:employee_id, :effective_from, :ctc_annual, :currency])
    |> validate_required([:employee_id, :effective_from, :ctc_annual])
  end
end
