defmodule Payroll.Reimbursements.Claim do
  use Ecto.Schema
  import Ecto.Changeset

  schema "claims" do
    field :category, :string
    field :amount, :decimal
    field :status, :string, default: "pending"
    field :description, :string

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :approver, Payroll.HR.Employee, foreign_key: :approver_id

    timestamps(type: :utc_datetime)
  end

  def changeset(claim, attrs) do
    claim
    |> cast(attrs, [:employee_id, :approver_id, :category, :amount, :status, :description])
    |> validate_required([:employee_id, :category, :amount])
    |> validate_inclusion(:status, ~w(pending approved rejected paid))
  end
end
