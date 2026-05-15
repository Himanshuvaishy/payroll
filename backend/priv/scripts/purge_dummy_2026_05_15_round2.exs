# Second purge pass after Himanshu confirmed everything in
# Reimbursements / Salary / Tax / Late was dummy test data.
#
# Run on prod via:
#
#   payroll rpc 'Code.eval_file("/opt/payroll/backend/priv/scripts/purge_dummy_2026_05_15_round2.exs")'
#
# What it clears:
#
#   1. All reimbursement claims (5 rows — Himanshu × 3, Hanif × 1,
#      Arbaz × 1). Test inserts from 2026-05-11/12 while exercising
#      the claim flow.
#   2. All remaining salary_structures (3 rows: Harshit ₹350k,
#      Himanshu ₹500k, Anubhav ₹3M). The first purge kept these
#      because they had non-25k amounts; this pass drops them too
#      since Himanshu confirmed they were also dummy. Cascades to
#      pay_components (15 rows).
#   3. Every attendance_log with a late_reason set or a
#      review_status other than "approved" (7 rows). These were
#      the test entries used to exercise the late-coming review
#      flow ("Traffic / vehicle issue", "Public transport delay",
#      etc.).
#
# What stays:
#
#   - 2 attendance_logs from 2026-05-12 with no late_reason and
#     status=approved (Himanshu + Anubhav). Real-looking on-time
#     check-ins; Himanshu said "remove late data" specifically,
#     not "remove all attendance".
#   - 0 it_declarations / declaration_items (already empty).

import Ecto.Query
alias Payroll.Repo
alias Payroll.Reimbursements.Claim
alias Payroll.Payroll.{SalaryStructure, PayComponent}
alias Payroll.Attendance.AttendanceLog

Repo.transaction(fn ->
  {n_claims, _} = Repo.delete_all(Claim)
  IO.puts("claims deleted: #{n_claims}")

  remaining_struct_ids =
    from(s in SalaryStructure, select: s.id) |> Repo.all()

  {n_pc, _} =
    from(c in PayComponent, where: c.salary_structure_id in ^remaining_struct_ids)
    |> Repo.delete_all()

  IO.puts("pay_components deleted: #{n_pc}")

  {n_struct, _} = Repo.delete_all(SalaryStructure)
  IO.puts("salary_structures deleted: #{n_struct}")

  # "Late data" = anything that was reviewed (or pending review) for
  # late-coming, plus any admin-marked Absent rows. Plain on-time
  # check-ins (review_status=approved, late_reason=nil) are spared.
  {n_logs, _} =
    from(l in AttendanceLog,
      where: not is_nil(l.late_reason) or l.review_status != "approved"
    )
    |> Repo.delete_all()

  IO.puts("late attendance_logs deleted: #{n_logs}")
end)
