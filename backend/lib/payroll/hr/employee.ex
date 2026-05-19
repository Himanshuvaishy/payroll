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
    field :status, :string, default: "active"
    field :shift, :string, default: "morning"

    # HR fields added 2026-05-19 — emergency contact for safety / urgent
    # ops issues, probation end date for confirmation-review tracking.
    # All nullable so admin can fill them in lazily.
    field :emergency_contact_name, :string
    field :emergency_contact_phone, :string
    field :emergency_contact_relation, :string
    field :probation_end_date, :date

    belongs_to :company, Payroll.Accounts.Company
    belongs_to :user, Payroll.Accounts.User
    belongs_to :department, Payroll.HR.Department
    belongs_to :designation, Payroll.HR.Designation
    belongs_to :manager, __MODULE__

    has_many :salary_structures, Payroll.Payroll.SalaryStructure
    has_many :payslips, Payroll.Payroll.Payslip
    has_many :leave_requests, Payroll.Attendance.LeaveRequest
    has_many :claims, Payroll.Reimbursements.Claim
    has_many :it_declarations, Payroll.Tax.ITDeclaration

    timestamps(type: :utc_datetime)
  end

  @fields ~w(employee_code date_of_joining date_of_birth gender pan
             aadhaar_last4 bank_account_last4 ifsc status shift
             emergency_contact_name emergency_contact_phone
             emergency_contact_relation probation_end_date
             company_id user_id department_id designation_id manager_id)a

  def changeset(employee, attrs) do
    employee
    |> cast(attrs, @fields)
    |> validate_required([:company_id, :employee_code, :date_of_joining])
    |> validate_inclusion(:status, ~w(active inactive resigned terminated))
    |> validate_inclusion(:shift, ~w(morning evening tech ops))
    |> unique_constraint([:company_id, :employee_code])
  end
end
