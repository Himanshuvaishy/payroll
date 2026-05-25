defmodule Payroll.Attendance.LeaveType do
  use Ecto.Schema
  import Ecto.Changeset

  @carry_forward_kinds ~w(none monthly year_end)

  schema "leave_types" do
    field :name, :string
    field :code, :string
    field :annual_quota, :decimal
    field :monthly_quota, :decimal

    # Policy rules added 2026-05-25 from the Salad House HR policy.
    # See backend/priv/repo/migrations/20260525100000_extend_leave_types_with_policy.exs
    # and docs/LEAVE_POLICY_PHASE_1.md for the semantics.
    field :carry_forward_kind, :string, default: "none"
    field :description, :string
    field :max_consecutive_days, :integer
    field :min_consecutive_days, :integer
    field :min_notice_hours, :integer
    field :min_notice_days, :integer
    field :requires_medical_cert_after_days, :integer
    field :probation_allowed_days, :decimal, default: Decimal.new(0)
    field :accrual_per_n_working_days, :integer
    field :active, :boolean, default: true

    belongs_to :company, Payroll.Accounts.Company

    timestamps(type: :utc_datetime)
  end

  @fields ~w(
    company_id name code annual_quota monthly_quota
    carry_forward_kind description
    max_consecutive_days min_consecutive_days
    min_notice_hours min_notice_days
    requires_medical_cert_after_days probation_allowed_days
    accrual_per_n_working_days active
  )a

  def changeset(t, attrs) do
    t
    |> cast(attrs, @fields)
    |> validate_required([:company_id, :name, :code])
    |> validate_inclusion(:carry_forward_kind, @carry_forward_kinds)
    |> validate_number(:max_consecutive_days, greater_than: 0)
    |> validate_number(:min_consecutive_days, greater_than: 0)
    |> validate_number(:min_notice_hours, greater_than_or_equal_to: 0)
    |> validate_number(:min_notice_days, greater_than_or_equal_to: 0)
    |> validate_number(:requires_medical_cert_after_days, greater_than: 0)
    |> validate_number(:accrual_per_n_working_days, greater_than: 0)
  end

  def carry_forward_kinds, do: @carry_forward_kinds
end
