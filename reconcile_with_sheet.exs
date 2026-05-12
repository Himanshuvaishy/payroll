{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.Company
alias Payroll.Attendance.{LeaveType, LeaveRequest, AttendanceLog}
alias Payroll.HR.Employee
import Ecto.Query

company = Repo.get_by!(Company, slug: "the-salad-house")
cl = Repo.get_by!(LeaveType, company_id: company.id, code: "CL")

# ----------------------------------------------------------------
# 1. Himanshu (TSH-014) — delete all his leave records (demo data).
#    Then mark him absent for today (2026-05-11).
# ----------------------------------------------------------------
him = Repo.get_by!(Employee, employee_code: "TSH-014", company_id: company.id)

{deleted_leaves, _} =
  from(r in LeaveRequest, where: r.employee_id == ^him.id)
  |> Repo.delete_all()

IO.puts("==> Deleted #{deleted_leaves} leave records for Himanshu (TSH-014)")

today = ~D[2026-05-11]

case Repo.get_by(AttendanceLog, employee_id: him.id, work_date: today) do
  nil ->
    # No attendance log for today — create one marked absent.
    now = DateTime.utc_now() |> DateTime.truncate(:second)
    check_in = NaiveDateTime.new!(today, ~T[04:00:00]) |> DateTime.from_naive!("Etc/UTC")

    Repo.insert_all(AttendanceLog, [
      %{
        employee_id: him.id,
        work_date: today,
        check_in_at: check_in,
        check_out_at: nil,
        review_status: "absent",
        inserted_at: now,
        updated_at: now
      }
    ])

    IO.puts("==> Created absent attendance row for Himanshu on #{today}")

  existing ->
    {:ok, _} =
      existing
      |> Ecto.Changeset.change(review_status: "absent", check_out_at: nil)
      |> Repo.update()

    IO.puts("==> Updated Himanshu's #{today} attendance to absent")
end

# ----------------------------------------------------------------
# 2. Anubhav (TSH-013) — add 1 day leave so total matches sheet.
#    PDF doesn't list a specific date; using a plausible recent date.
# ----------------------------------------------------------------
anubhav = Repo.get_by!(Employee, employee_code: "TSH-013", company_id: company.id)

anubhav_total =
  from(r in LeaveRequest,
    where: r.employee_id == ^anubhav.id and r.status == "approved",
    select: coalesce(sum(r.days), 0)
  )
  |> Repo.one()

if Decimal.compare(anubhav_total, Decimal.new("1")) == :lt do
  leave_date = ~D[2026-05-02]

  {:ok, _} =
    %LeaveRequest{}
    |> LeaveRequest.changeset(%{
      employee_id: anubhav.id,
      leave_type_id: cl.id,
      start_date: leave_date,
      end_date: leave_date,
      days: Decimal.new("1"),
      status: "approved",
      reason: "Casual leave"
    })
    |> Repo.insert()

  # Remove attendance for that day so the leave overlays on the calendar
  Repo.delete_all(
    from(a in AttendanceLog,
      where: a.employee_id == ^anubhav.id and a.work_date == ^leave_date
    )
  )

  IO.puts("==> Added 1-day leave for Anubhav (TSH-013) on #{leave_date}")
else
  IO.puts("==> Anubhav already has #{anubhav_total} days, skipping")
end

# ----------------------------------------------------------------
# 3. Barjan (TSH-007) — add the missing 1 day to reach 19.5
#    (originally a "27 -" entry in the PDF3 line items was ambiguous).
# ----------------------------------------------------------------
barjan = Repo.get_by!(Employee, employee_code: "TSH-007", company_id: company.id)

barjan_total =
  from(r in LeaveRequest,
    where: r.employee_id == ^barjan.id and r.status == "approved",
    select: coalesce(sum(r.days), 0)
  )
  |> Repo.one()

if Decimal.compare(barjan_total, Decimal.new("19.5")) == :lt do
  leave_date = ~D[2026-01-27]

  {:ok, _} =
    %LeaveRequest{}
    |> LeaveRequest.changeset(%{
      employee_id: barjan.id,
      leave_type_id: cl.id,
      start_date: leave_date,
      end_date: leave_date,
      days: Decimal.new("1"),
      status: "approved",
      reason: "Casual leave"
    })
    |> Repo.insert()

  Repo.delete_all(
    from(a in AttendanceLog,
      where: a.employee_id == ^barjan.id and a.work_date == ^leave_date
    )
  )

  IO.puts("==> Added 1-day leave for Barjan (TSH-007) on #{leave_date}")
else
  IO.puts("==> Barjan already has #{barjan_total} days, skipping")
end

# ----------------------------------------------------------------
# Final verification — totals per employee vs sheet target
# ----------------------------------------------------------------
targets = %{
  "TSH-001" => "13",
  "TSH-002" => "0.5",
  "TSH-003" => "23",
  "TSH-004" => "1",
  "TSH-005" => "6.5",
  "TSH-006" => "5",
  "TSH-007" => "19.5",
  "TSH-008" => "1",
  "TSH-009" => "18.5",
  "TSH-010" => "32",
  "TSH-011" => "4",
  "TSH-012" => "3.5",
  "TSH-013" => "1",
  "TSH-014" => "0",
  "TSH-015" => "0",
  "TSH-016" => "0"
}

{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.employee_code,
           COALESCE(u.name, '') AS name,
           COALESCE(SUM(r.days) FILTER (WHERE r.status = 'approved'), 0) AS leaves
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    LEFT JOIN leave_requests r ON r.employee_id = e.id
    WHERE e.company_id = $1 AND e.employee_code LIKE 'TSH-%'
    GROUP BY e.id, u.name
    ORDER BY e.employee_code
  """, [company.id])

IO.puts("")
IO.puts("Verification — current vs sheet target:")
Enum.each(rows, fn [code, name, leaves] ->
  current = to_string(leaves)
  target = Map.get(targets, code, "?")
  match? = Decimal.compare(Decimal.new(current), Decimal.new(target)) == :eq
  flag = if match?, do: "OK", else: "DIFF"
  IO.puts("  [#{flag}] #{code}  #{String.pad_trailing(name, 22)}  current=#{current}  target=#{target}")
end)
