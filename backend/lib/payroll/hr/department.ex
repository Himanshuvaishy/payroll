defmodule Payroll.HR.Department do
  use Ecto.Schema
  import Ecto.Changeset

  schema "departments" do
    field :name, :string
    field :code, :string

    belongs_to :company, Payroll.Accounts.Company
    has_many :employees, Payroll.HR.Employee

    timestamps(type: :utc_datetime)
  end

  def changeset(department, attrs) do
    department
    |> cast(attrs, [:name, :code, :company_id])
    |> validate_required([:name, :company_id])
  end
end
