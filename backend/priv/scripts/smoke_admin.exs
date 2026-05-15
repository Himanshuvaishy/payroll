# Quick admin-data smoke test. Verifies the main admin-facing
# data getters still work after the recent purges, and prints
# row counts so we can sanity-check empty states.

import Ecto.Query
alias Payroll.Repo
alias Payroll.HR.Employee
alias Payroll.Accounts.{User, Company}

company = Repo.one(from c in Company, limit: 1)

# Find an owner via memberships (role lives on the membership join,
# not on the user record).
membership =
  Repo.one(
    from m in Payroll.Accounts.Membership,
      where: m.company_id == ^company.id and m.role == "owner" and m.active == true,
      preload: [:user],
      limit: 1
  )

admin = membership && membership.user
scope = %Payroll.Scope{user: admin, company: company, role: membership && membership.role}

IO.puts("=== ADMIN DATA SMOKE ===")
IO.puts("company: #{company && company.name}")
IO.puts("admin:   #{admin && admin.name} (#{scope.role})")

today = Date.utc_today()

probe = fn name, fun ->
  try do
    out = fun.()
    IO.puts("#{name}: #{inspect(out)}")
  rescue
    e -> IO.puts("#{name}: FAIL — #{Exception.message(e)}")
  end
end

probe.("employees count", fn ->
  scope |> Payroll.HR.list_employees() |> length
end)

probe.("approved leave_requests", fn ->
  Repo.aggregate(
    from(r in Payroll.Attendance.LeaveRequest, where: r.status == "approved"),
    :count
  )
end)

probe.("pending leave_requests", fn ->
  Repo.aggregate(
    from(r in Payroll.Attendance.LeaveRequest, where: r.status == "pending"),
    :count
  )
end)

probe.("attendance_logs total", fn ->
  Repo.aggregate(Payroll.Attendance.AttendanceLog, :count)
end)

probe.("salary_structures total", fn ->
  Repo.aggregate(Payroll.Payroll.SalaryStructure, :count)
end)

probe.("payslips total", fn ->
  Repo.aggregate(Payroll.Payroll.Payslip, :count)
end)

probe.("pay_runs total", fn ->
  Repo.aggregate(Payroll.Payroll.PayRun, :count)
end)

probe.("reimbursement claims total", fn ->
  Repo.aggregate(Payroll.Reimbursements.Claim, :count)
end)

probe.("holidays this year", fn ->
  Repo.aggregate(Payroll.Attendance.Holiday, :count)
end)

probe.("daily_attendance(today) row count", fn ->
  if function_exported?(Payroll.Attendance, :daily_attendance_for_company, 2) do
    Payroll.Attendance.daily_attendance_for_company(scope, today) |> length()
  else
    "function not found"
  end
end)
