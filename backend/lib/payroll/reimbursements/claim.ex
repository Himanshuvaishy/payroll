defmodule Payroll.Reimbursements.Claim do
  use Ecto.Schema
  import Ecto.Changeset

  schema "claims" do
    field :category, :string
    field :amount, :decimal
    field :status, :string
    field :description, :string
    field :employee_id, :id
    field :approver_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(claim, attrs) do
    claim
    |> cast(attrs, [:category, :amount, :status, :description])
    |> validate_required([:category, :amount, :status, :description])
  end
end
