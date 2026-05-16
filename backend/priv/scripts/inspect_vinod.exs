import Ecto.Query
alias Payroll.Repo
alias Payroll.HR.{Employee, ShiftOverride}
alias Payroll.Accounts.{User, Company}

emp =
  from(e in Employee,
    join: u in User, on: u.id == e.user_id,
    where: u.name == "Vinod Singh Koranga" or e.employee_code == "TSH-001",
    preload: [:user]
  )
  |> Repo.one()

IO.puts("== Vinod ==")
IO.puts("  id              = #{emp.id}")
IO.puts("  default shift   = #{emp.shift}")
IO.puts("  date_of_joining = #{emp.date_of_joining}")
IO.puts("  status          = #{emp.status}")

today_ist =
  DateTime.utc_now() |> DateTime.add(19_800, :second) |> DateTime.to_date()

IO.puts("  today (IST)     = #{today_ist}")

overrides =
  from(o in ShiftOverride,
    where: o.employee_id == ^emp.id,
    order_by: [desc: o.date],
    limit: 8,
    select: %{date: o.date, shift: o.shift}
  )
  |> Repo.all()

IO.puts("  recent overrides:")
Enum.each(overrides, fn o -> IO.puts("    #{o.date} -> #{o.shift}") end)

company = Repo.get!(Company, emp.company_id)
scope = %Payroll.Scope{user: emp.user, company: company, role: "owner"}
rows = Payroll.Attendance.daily_roll_call(scope, today_ist)
v = Enum.find(rows, fn r -> r.employee_id == emp.id end)
IO.puts("\n== Daily roll-call entry for Vinod today ==")
IO.inspect(v)
