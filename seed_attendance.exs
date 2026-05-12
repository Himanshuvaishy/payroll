{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.HR.Employee
alias Payroll.Attendance.{AttendanceLog, LeaveRequest}
import Ecto.Query

today = Date.utc_today()
IO.puts("Today: #{today}")

employees =
  from(e in Employee, where: e.company_id == 1, order_by: e.employee_code)
  |> Repo.all()

IO.puts("Found #{length(employees)} employees")

# Build set of leave dates per employee (expand date ranges)
leave_rows =
  from(l in LeaveRequest,
    join: e in Employee,
    on: l.employee_id == e.id,
    where: e.company_id == 1,
    select: {l.employee_id, l.start_date, l.end_date}
  )
  |> Repo.all()

leave_dates_by_emp =
  Enum.reduce(leave_rows, %{}, fn {eid, sd, ed}, acc ->
    dates = Date.range(sd, ed) |> Enum.to_list()
    Map.update(acc, eid, MapSet.new(dates), fn existing ->
      Enum.into(dates, existing)
    end)
  end)

now = DateTime.utc_now() |> DateTime.truncate(:second)

rows =
  Enum.flat_map(employees, fn emp ->
    leave_days = Map.get(leave_dates_by_emp, emp.id, MapSet.new())

    Date.range(emp.date_of_joining, today)
    |> Enum.filter(fn d -> Date.day_of_week(d) != 7 end)
    |> Enum.reject(fn d -> MapSet.member?(leave_days, d) end)
    |> Enum.map(fn d ->
      check_in =
        NaiveDateTime.new!(d, ~T[04:00:00])
        |> DateTime.from_naive!("Etc/UTC")

      check_out =
        NaiveDateTime.new!(d, ~T[12:30:00])
        |> DateTime.from_naive!("Etc/UTC")

      %{
        employee_id: emp.id,
        work_date: d,
        check_in_at: check_in,
        check_out_at: check_out,
        review_status: "approved",
        inserted_at: now,
        updated_at: now
      }
    end)
  end)

IO.puts("Generating #{length(rows)} attendance log rows")

# Insert in chunks of 500 to be safe on the managed Postgres free tier
{total_inserted, _} =
  rows
  |> Enum.chunk_every(500)
  |> Enum.reduce({0, nil}, fn chunk, {acc, _} ->
    {n, _} = Repo.insert_all(AttendanceLog, chunk)
    {acc + n, nil}
  end)

IO.puts("Inserted #{total_inserted} attendance log rows")

# Sanity check per employee
{:ok, %{rows: prows}} =
  Repo.query("""
    SELECT e.employee_code,
           e.date_of_joining,
           (SELECT count(*) FROM attendance_logs a WHERE a.employee_id = e.id) AS att_days,
           (SELECT count(*) FROM leave_requests l WHERE l.employee_id = e.id) AS leaves
    FROM employees e
    WHERE e.company_id = 1
    ORDER BY e.employee_code
  """)

IO.puts("\nPer-employee summary:")
Enum.each(prows, fn [code, doj, att, lv] ->
  IO.puts("  #{code}  doj=#{doj}  attendance_days=#{att}  leaves=#{lv}")
end)

{:ok, %{rows: [[total]]}} = Repo.query("SELECT count(*) FROM attendance_logs")
IO.puts("\nTotal attendance_logs in DB: #{total}")
