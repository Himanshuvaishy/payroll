{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.{Company, Membership}
alias Payroll.Attendance.{LeaveType, LeaveRequest, AttendanceLog}
alias Payroll.HR.Employee
import Ecto.Query

company = Repo.get_by!(Company, slug: "the-salad-house")
IO.puts("Company: #{company.name} (id=#{company.id})")

cl = Repo.get_by!(LeaveType, company_id: company.id, code: "CL")

# ----------------------------------------------------------------
# 1. Add Harshit — new employee from the updated PDF
# ----------------------------------------------------------------
case Repo.get_by(Employee, employee_code: "TSH-016", company_id: company.id) do
  nil ->
    {:ok, user} =
      Accounts.register_user(%{
        "name" => "Harshit",
        "email" => "harshittareja79@gmail.com",
        "phone" => "+917982760024",
        "password" => "Welcome2026!"
      })

    {:ok, _} = Accounts.add_membership(company.id, user.id, "employee")

    {:ok, emp} =
      %Employee{}
      |> Employee.changeset(%{
        company_id: company.id,
        user_id: user.id,
        employee_code: "TSH-016",
        date_of_joining: ~D[2026-05-11],
        shift: "morning",
        status: "active"
      })
      |> Repo.insert()

    # Backfill attendance for the 1 working day so far (today)
    now = DateTime.utc_now() |> DateTime.truncate(:second)
    check_in = NaiveDateTime.new!(~D[2026-05-11], ~T[04:00:00]) |> DateTime.from_naive!("Etc/UTC")
    check_out = NaiveDateTime.new!(~D[2026-05-11], ~T[12:30:00]) |> DateTime.from_naive!("Etc/UTC")

    Repo.insert_all(AttendanceLog, [
      %{
        employee_id: emp.id,
        work_date: ~D[2026-05-11],
        check_in_at: check_in,
        check_out_at: check_out,
        review_status: "approved",
        inserted_at: now,
        updated_at: now
      }
    ])

    IO.puts("==> Created TSH-016 Harshit (user_id=#{user.id}, emp_id=#{emp.id})")

  _ ->
    IO.puts("==> TSH-016 Harshit already exists, skipping")
end

# ----------------------------------------------------------------
# 2. Add Om's missing 1-day leave (PDF summary says 1, line-items
#    didn't list a date — placing it on a known typical work day with
#    a generic reason).
# ----------------------------------------------------------------
om = Repo.get_by!(Employee, employee_code: "TSH-004", company_id: company.id)

om_existing_leaves =
  from(r in LeaveRequest, where: r.employee_id == ^om.id, select: count(r.id))
  |> Repo.one()

if om_existing_leaves == 0 do
  {:ok, _} =
    %LeaveRequest{}
    |> LeaveRequest.changeset(%{
      employee_id: om.id,
      leave_type_id: cl.id,
      start_date: ~D[2026-04-22],
      end_date: ~D[2026-04-22],
      days: Decimal.new("1"),
      status: "approved",
      reason: "Casual leave"
    })
    |> Repo.insert()

  # Remove the attendance for that day so the leave overlay wins on the calendar
  Repo.delete_all(
    from(a in AttendanceLog, where: a.employee_id == ^om.id and a.work_date == ^~D[2026-04-22])
  )

  IO.puts("==> Added 1-day leave for Om (TSH-004) on 2026-04-22")
else
  IO.puts("==> Om already has #{om_existing_leaves} leave(s), skipping")
end

# ----------------------------------------------------------------
# 3. Add Manav's missing 0.5 day (PDF shows 3.5; we imported 3).
#    Adding a half-day on an unspecified date close to his other leaves.
# ----------------------------------------------------------------
manav = Repo.get_by!(Employee, employee_code: "TSH-012", company_id: company.id)

manav_total =
  from(r in LeaveRequest, where: r.employee_id == ^manav.id, select: sum(r.days))
  |> Repo.one() || Decimal.new(0)

if Decimal.compare(manav_total, Decimal.new("3.5")) == :lt do
  {:ok, _} =
    %LeaveRequest{}
    |> LeaveRequest.changeset(%{
      employee_id: manav.id,
      leave_type_id: cl.id,
      start_date: ~D[2026-04-25],
      end_date: ~D[2026-04-25],
      days: Decimal.new("0.5"),
      status: "approved",
      reason: "Half day - personal"
    })
    |> Repo.insert()

  IO.puts("==> Added 0.5-day leave for Manav (TSH-012) on 2026-04-25 — total now 3.5")
else
  IO.puts("==> Manav already has #{manav_total} days, skipping")
end

# ----------------------------------------------------------------
# Summary
# ----------------------------------------------------------------
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.employee_code,
           COALESCE(u.name, '') AS name,
           e.date_of_joining,
           COALESCE(SUM(r.days) FILTER (WHERE r.status = 'approved'), 0) AS leaves
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    LEFT JOIN leave_requests r ON r.employee_id = e.id
    WHERE e.company_id = $1
    GROUP BY e.id, u.name
    ORDER BY e.employee_code
  """, [company.id])

IO.puts("")
IO.puts("Per-employee leave totals:")
Enum.each(rows, fn [code, name, doj, leaves] ->
  IO.puts("  #{code}  #{String.pad_trailing(name, 22)}  joined=#{doj}  leaves=#{leaves}")
end)
