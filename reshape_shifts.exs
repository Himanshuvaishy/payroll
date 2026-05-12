{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.{Company, User}
alias Payroll.HR.Employee
import Ecto.Query

company = Repo.get_by!(Company, slug: "the-salad-house")

# ----------------------------------------------------------------
# 1. Reshape shifts to match Divya's sheet:
#    MORNING : Arbaz, Atul, Hanif, Kritika, Nandani, Om, Ravi  (+ Divya)
#    EVENING : Barjan, Chirag, Dilbar, Manav, Vinod
#    TECH    : Anubhav, Himanshu, Suraj, Harshit
# ----------------------------------------------------------------
moves = [
  # code,    new_shift
  {"TSH-007", "evening"},  # Barjan was morning, sheet shows evening
  {"TSH-013", "tech"},     # Anubhav
  {"TSH-014", "tech"},     # Himanshu
  {"TSH-015", "tech"},     # Suraj
  {"TSH-016", "tech"}      # Harshit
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

# ----------------------------------------------------------------
# 2. Re-add Divya as a morning-shift employee. She's still an OWNER
#    (membership role unchanged) — this just gives her an employee
#    record so she appears in the daily attendance roll-call.
# ----------------------------------------------------------------
divya =
  Repo.one(
    from(u in User,
      where: u.phone == "+919910074374",
      limit: 1
    )
  )

if divya do
  existing =
    Repo.one(
      from(e in Employee,
        where: e.user_id == ^divya.id and e.company_id == ^company.id,
        limit: 1
      )
    )

  if existing do
    if existing.shift != "morning" do
      {:ok, _} =
        existing
        |> Ecto.Changeset.change(shift: "morning")
        |> Repo.update()

      IO.puts("  Divya: shift moved to morning (#{existing.employee_code})")
    else
      IO.puts("  Divya already on morning shift (#{existing.employee_code})")
    end
  else
    {:ok, emp} =
      %Employee{}
      |> Employee.changeset(%{
        company_id: company.id,
        user_id: divya.id,
        employee_code: "OWNER-DIVYA",
        date_of_joining: ~D[2024-01-01],
        shift: "morning",
        status: "active"
      })
      |> Repo.insert()

    IO.puts("  Divya: created employee record #{emp.employee_code} on morning shift")
  end
else
  IO.puts("ERROR: no user with phone +919910074374")
end

# ----------------------------------------------------------------
# Final summary
# ----------------------------------------------------------------
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.shift, e.employee_code, COALESCE(u.name, '(no name)')
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = $1 AND e.status = 'active'
    ORDER BY
      CASE e.shift WHEN 'morning' THEN 1 WHEN 'evening' THEN 2 WHEN 'tech' THEN 3 ELSE 4 END,
      e.employee_code
  """, [company.id])

IO.puts("")
IO.puts("=== Active roster by shift ===")
Enum.reduce(rows, nil, fn [shift, code, name], prev ->
  if shift != prev do
    IO.puts("\n[#{String.upcase(shift)}]")
  end

  IO.puts("  #{code}  #{name}")
  shift
end)
