{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.Company
alias Payroll.HR.Employee

company = Repo.get_by!(Company, slug: "the-salad-house")

moves = [
  {"OWNER-DIVYA", "ops"},  # Divya
  {"TSH-004",      "ops"}  # Om
]

Enum.each(moves, fn {code, new_shift} ->
  case Repo.get_by(Employee, employee_code: code, company_id: company.id) do
    nil ->
      IO.puts("SKIP: no employee #{code}")

    emp ->
      if emp.shift == new_shift do
        IO.puts("  #{code} already on #{new_shift}, skipping")
      else
        {:ok, _} =
          emp
          |> Ecto.Changeset.change(shift: new_shift)
          |> Repo.update()

        IO.puts("  #{code}: #{emp.shift} -> #{new_shift}")
      end
  end
end)

{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.shift, e.employee_code, COALESCE(u.name, '')
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = $1 AND e.status = 'active'
    ORDER BY
      CASE e.shift WHEN 'morning' THEN 1 WHEN 'evening' THEN 2
                   WHEN 'tech' THEN 3 WHEN 'ops' THEN 4 ELSE 5 END,
      e.employee_code
  """, [company.id])

IO.puts("\n=== Active roster by shift ===")
Enum.reduce(rows, nil, fn [shift, code, name], prev ->
  if shift != prev, do: IO.puts("\n[#{String.upcase(shift)}]")
  IO.puts("  #{code}  #{name}")
  shift
end)
