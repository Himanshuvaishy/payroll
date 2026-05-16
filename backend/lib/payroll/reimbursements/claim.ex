defmodule Payroll.Reimbursements.Claim do
  use Ecto.Schema
  import Ecto.Changeset

  schema "claims" do
    field :category, :string
    field :amount, :decimal
    field :status, :string, default: "pending"
    field :description, :string
    field :expense_date, :date
    field :approved_at, :utc_datetime
    field :rejected_at, :utc_datetime
    field :paid_at, :utc_datetime
    field :reject_reason, :string
    field :details, :map, default: %{}
    field :shared_with_finance_at, :utc_datetime
    field :shared_with_finance_phones, {:array, :string}, default: []

    belongs_to :employee, Payroll.HR.Employee
    belongs_to :approver, Payroll.HR.Employee, foreign_key: :approver_id
    belongs_to :reimbursement_type, Payroll.Reimbursements.Type

    has_many :attachments, Payroll.Reimbursements.Attachment,
      foreign_key: :claim_id,
      on_replace: :delete

    timestamps(type: :utc_datetime)
  end

  @cast_fields ~w(
    employee_id approver_id category amount status description
    expense_date reimbursement_type_id approved_at rejected_at paid_at reject_reason
    details shared_with_finance_at shared_with_finance_phones
  )a

  def changeset(claim, attrs) do
    claim
    |> cast(attrs, @cast_fields)
    |> validate_required([:employee_id, :category, :amount, :expense_date])
    |> validate_inclusion(:status, ~w(pending approved rejected paid))
    |> validate_number(:amount, greater_than: 0)
  end
end
