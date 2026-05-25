defmodule Payroll.Repo.Migrations.ExtendLeaveTypesWithPolicy do
  use Ecto.Migration

  @moduledoc """
  Extends the leave_types schema with the policy rules that the
  Salad House HR policy (Version 1.0, May 2026) needs. Until now
  leave_types only carried name/code/quota; the new columns let us
  encode:

    • Carry-forward semantics: monthly lapse (CL/SL) vs year-end
      lapse (EL) vs none.
    • Consecutive-day bounds: CL ≤ 3, EL ≥ 3.
    • Notice requirements: CL 2 hours, EL 7 days.
    • Probation allowance: CL/SL 1 each, EL not accrued.
    • Accrual cadence: EL 1 day per 20 worked days.
    • Documentation: SL needs medical cert for ≥ 2 consecutive days.
    • Active flag so we can archive types without breaking the FK
      on historical leave_requests.

  Phase 2 (next sprint) will add the balance engine + enforcement
  using these fields. Phase 1 is JUST the structure plus the
  admin/employee viewing surface.
  """

  def change do
    alter table(:leave_types) do
      # "none" | "monthly" | "year_end" — how unused leave is treated.
      # CL/SL: monthly. EL: year_end. Others: none.
      add :carry_forward_kind, :string, default: "none", null: false

      # Display/edit description shown on /leave-policy.
      add :description, :text

      add :max_consecutive_days, :integer
      add :min_consecutive_days, :integer

      # Salad House CL = 2 HOURS notice, EL = 7 DAYS. We store both
      # separately because mixing units is hostile to the admin UI.
      # Either / both may be null (= no rule for that unit).
      add :min_notice_hours, :integer
      add :min_notice_days, :integer

      add :requires_medical_cert_after_days, :integer

      # Days allowed for THIS type during the 3-month probation
      # window. CL/SL: 1 each. EL: 0 (no accrual on probation).
      add :probation_allowed_days, :decimal, precision: 6, scale: 2, default: 0, null: false

      # For accrual-based types: every N worked days = 1 day of this
      # leave. EL: 20. Null for non-accrual types (which just get the
      # full annual_quota at start of year).
      add :accrual_per_n_working_days, :integer

      # Soft-delete. Lets us archive "Other" / "Emergency Leave"
      # without orphaning the 69 historical leave_requests that still
      # FK back to them.
      add :active, :boolean, default: true, null: false
    end

    create index(:leave_types, [:company_id, :active])
  end
end
