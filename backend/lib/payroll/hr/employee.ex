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

    # Per-employee opt-out list for the verification documents
    # checklist. Each entry is a doc kind ("salary", "experience", …)
    # that admin marked "Not required for this employee" (e.g. a
    # fresher won't have salary slips). The frontend hides those
    # rows from the Documents table and excludes them from the
    # Submitted / Required count.
    field :excluded_doc_kinds, {:array, :string}, default: []

    # Exit Process checklist state — populated only when the admin
    # opens the ex-employee detail page and starts ticking items
    # off. Empty %{} means "use the default template baked into the
    # frontend (SOP-01 v1.0)". Shape is frontend-driven; see
    # migration 20260604050000 for documented shape. Added
    # 2026-06-04.
    field :exit_checklist, :map, default: %{}

    # Per-employee toggle for the three off-payroll kitchen tools
    # (Amigo PayRoll itself + Task Manager + Recipe Calculator). Shape:
    #   %{"amigo_payroll" => true, "task_manager" => false, ...}
    # Empty %{} means every tool is OFF until admin flips a switch.
    # Surfaced on /admin/employees/[id] only for kitchen-dept
    # employees whose designation isn't "Kitchen Support" (the
    # junior bucket that doesn't get tool access by policy). Per
    # Himanshu 2026-06-09.
    field :tool_access, :map, default: %{}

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
             excluded_doc_kinds exit_checklist tool_access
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
