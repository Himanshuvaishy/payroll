{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
import Ecto.Query

{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.id, e.employee_code, e.user_id, COALESCE(u.name, ''),
           COALESCE(u.email, ''), COALESCE(u.phone, ''),
           e.date_of_joining, e.status
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = 1
    ORDER BY e.employee_code
  """)

IO.puts("All employee rows on The Salad House:")
Enum.each(rows, fn [id, code, uid, name, email, phone, doj, status] ->
  IO.puts(
    "  emp_id=#{id}  #{code}  user_id=#{uid || "—"}  " <>
      "#{String.pad_trailing(name, 22)}  email=#{String.pad_trailing(email, 32)}  " <>
      "phone=#{String.pad_trailing(phone, 16)}  doj=#{doj}  status=#{status}"
  )
end)
