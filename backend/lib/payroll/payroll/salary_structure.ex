defmodule Payroll.Payroll.SalaryStructure do
  use Ecto.Schema
  import Ecto.Changeset

  schema "salary_structures" do
    field :effective_from, :date
    field :ctc_annual, :decimal
    field :currency, :string
    field :employee_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(salary_structure, attrs) do
    salary_structure
    |> cast(attrs, [:effective_from, :ctc_annual, :currency])
    |> validate_required([:effective_from, :ctc_annual, :currency])
  end
end
