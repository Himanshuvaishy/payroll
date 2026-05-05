defmodule Payroll.HR.Employee do
  use Ecto.Schema
  import Ecto.Changeset

  schema "employees" do
    field :employee_code, :string
    field :date_of_joining, :date
    field :date_of_birth, :date
    field :gender, :string
    field :pan, :string
    field :aadhaar_last4, :string
    field :bank_account_last4, :string
    field :ifsc, :string
    field :status, :string
    field :company_id, :id
    field :user_id, :id
    field :department_id, :id
    field :designation_id, :id
    field :manager_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(employee, attrs) do
    employee
    |> cast(attrs, [:employee_code, :date_of_joining, :date_of_birth, :gender, :pan, :aadhaar_last4, :bank_account_last4, :ifsc, :status])
    |> validate_required([:employee_code, :date_of_joining, :date_of_birth, :gender, :pan, :aadhaar_last4, :bank_account_last4, :ifsc, :status])
  end
end
