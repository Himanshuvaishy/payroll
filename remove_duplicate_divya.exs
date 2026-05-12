{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.{Membership, User}
alias Payroll.HR.Employee
alias Payroll.Attendance.{AttendanceLog, LeaveRequest}
alias Payroll.Reimbursements.Claim
import Ecto.Query

# The duplicate Divya account that should not be on the payroll roster.
dup = Repo.get_by(User, email: "divya@crowdhr.in")

if dup do
  IO.puts("Removing duplicate Divya (user_id=#{dup.id}, email=#{dup.email})...")

  emps = from(e in Employee, where: e.user_id == ^dup.id) |> Repo.all()

  Enum.each(emps, fn emp ->
    Repo.delete_all(from(a in AttendanceLog, where: a.employee_id == ^emp.id))
    Repo.delete_all(from(l in LeaveRequest, where: l.employee_id == ^emp.id))
    Repo.delete_all(from(c in Claim, where: c.employee_id == ^emp.id))
    Repo.delete!(emp)
    IO.puts("  deleted Employee #{emp.employee_code}")
  end)

  {m, _} = Repo.delete_all(from(m in Membership, where: m.user_id == ^dup.id))
  IO.puts("  deleted #{m} membership(s)")

  Repo.delete!(dup)
  IO.puts("  deleted user")
else
  IO.puts("No duplicate Divya found (divya@crowdhr.in) — already clean")
end

# Sanity: count + list of payroll employees
{:ok, %{rows: [[total]]}} = Repo.query("SELECT count(*) FROM employees WHERE company_id = 1")
IO.puts("\nTotal employees on payroll: #{total}")

{:ok, %{rows: codes}} =
  Repo.query("SELECT employee_code FROM employees WHERE company_id = 1 ORDER BY employee_code")

IO.puts("Codes: " <> (codes |> Enum.map(fn [c] -> c end) |> Enum.join(", ")))
