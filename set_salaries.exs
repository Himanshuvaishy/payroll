{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.Company
alias Payroll.HR.Employee
alias Payroll.Payroll.{SalaryStructure, PayComponent}
import Ecto.Query

company = Repo.get_by!(Company, slug: "the-salad-house")

# Standard Indian-ish breakdown for ₹25,000/month gross
monthly_ctc = Decimal.new(25_000)
annual_ctc = Decimal.mult(monthly_ctc, Decimal.new(12))

components = [
  %{code: "BASIC", label: "Basic", kind: "earning", amount: Decimal.new("12500"), taxable: true},
  %{code: "HRA", label: "HRA", kind: "earning", amount: Decimal.new("5000"), taxable: true},
  %{code: "SPECIAL", label: "Special Allowance", kind: "earning", amount: Decimal.new("7500"), taxable: true}
]

today = Date.utc_today()
now = DateTime.utc_now() |> DateTime.truncate(:second)

employees =
  from(e in Employee,
    where: e.company_id == ^company.id and e.status == "active",
    order_by: e.employee_code
  )
  |> Repo.all()

IO.puts("Setting ₹#{monthly_ctc}/month salary for #{length(employees)} employees...")

Enum.each(employees, fn emp ->
  Repo.transaction(fn ->
    # Replace any existing structure for this employee
    existing =
      from(s in SalaryStructure, where: s.employee_id == ^emp.id)
      |> Repo.all()

    Enum.each(existing, fn s ->
      from(c in PayComponent, where: c.salary_structure_id == ^s.id)
      |> Repo.delete_all()

      Repo.delete!(s)
    end)

    {:ok, structure} =
      %SalaryStructure{}
      |> SalaryStructure.changeset(%{
        employee_id: emp.id,
        effective_from: today,
        ctc_annual: annual_ctc,
        currency: "INR"
      })
      |> Repo.insert()

    Enum.each(components, fn c ->
      {:ok, _} =
        %PayComponent{}
        |> PayComponent.changeset(Map.put(c, :salary_structure_id, structure.id))
        |> Repo.insert()
    end)
  end)

  IO.puts("  ✓ #{emp.employee_code}  CTC ₹#{annual_ctc}/yr  (₹#{monthly_ctc}/month)")
end)

# Summary
{:ok, %{rows: [[total]]}} =
  Repo.query(
    "SELECT count(*) FROM salary_structures s JOIN employees e ON e.id = s.employee_id WHERE e.company_id = $1",
    [company.id]
  )

IO.puts("\n#{total} salary structures live for The Salad House.")
IO.puts("Each: Basic ₹12,500 + HRA ₹5,000 + Special ₹7,500 = ₹25,000/month = ₹3,00,000/year.")
_ = now
