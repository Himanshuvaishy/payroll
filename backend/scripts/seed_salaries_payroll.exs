# 1. Seed ₹25,000/month salary for every Salad House employee
# 2. Generate retroactive monthly pay runs from May 2025 → April 2026
#
# Run on droplet:
#   MIX_ENV=prod mix run scripts/seed_salaries_payroll.exs

import Ecto.Query
alias Payroll.Repo
alias Payroll.HR.Employee
alias Payroll.Payroll, as: P
alias Payroll.Payroll.{SalaryStructure, PayComponent, PayRun}
alias Payroll.Scope

monthly_ctc = Decimal.new(25_000)
annual_ctc = Decimal.mult(monthly_ctc, 12)

# Standard Indian SMB split:
#   Basic            = 50%  of monthly = 12,500
#   House Rent Alw.  = 20%  of monthly =  5,000  (40% of basic — non-metro)
#   Special Allow.   = 30%  of monthly =  7,500  (balance)
# Total = 25,000
basic_amount = Decimal.new(12_500)
hra_amount = Decimal.new(5_000)
special_amount = Decimal.new(7_500)

company =
  Repo.one!(from(c in Payroll.Accounts.Company, where: c.name == "The Salad House"))

scope = %Scope{company: company, role: "owner", user: nil}

# Wipe past pay runs / payslips / payslip_items so we can re-seed cleanly.
IO.puts(">> Wiping existing pay runs + payslips for #{company.name}")

run_ids =
  Repo.all(from(r in PayRun, where: r.company_id == ^company.id, select: r.id))

if run_ids != [] do
  payslip_ids =
    Repo.all(from(p in Payroll.Payroll.Payslip, where: p.pay_run_id in ^run_ids, select: p.id))

  if payslip_ids != [] do
    Repo.delete_all(
      from(i in Payroll.Payroll.PayslipItem, where: i.payslip_id in ^payslip_ids)
    )

    Repo.delete_all(from(p in Payroll.Payroll.Payslip, where: p.id in ^payslip_ids))
  end

  Repo.delete_all(from(r in PayRun, where: r.id in ^run_ids))
end

employees =
  from(e in Employee,
    where: e.company_id == ^company.id and e.status == "active",
    preload: [:user]
  )
  |> Repo.all()

IO.puts(">> Seeding salaries for #{length(employees)} employees")

# ---------- 1. Create salary structures ----------

Enum.each(employees, fn emp ->
  # Wipe any prior salary structure for a clean slate
  from(s in SalaryStructure, where: s.employee_id == ^emp.id)
  |> Repo.all()
  |> Enum.each(fn s ->
    from(c in PayComponent, where: c.salary_structure_id == ^s.id) |> Repo.delete_all()
    Repo.delete!(s)
  end)

  {:ok, struct} =
    P.create_salary_structure(%{
      "employee_id" => emp.id,
      "effective_from" => emp.date_of_joining,
      "ctc_annual" => annual_ctc
    })

  # Standard Indian SMB split — meaningful breakdown for compensation view.
  components = [
    %{"code" => "BASIC",   "label" => "Basic",                "amount" => basic_amount,   "taxable" => true},
    %{"code" => "HRA",     "label" => "House Rent Allowance", "amount" => hra_amount,     "taxable" => false},
    %{"code" => "SPECIAL", "label" => "Special Allowance",    "amount" => special_amount, "taxable" => true}
  ]

  Enum.each(components, fn c ->
    {:ok, _} = P.add_pay_component(struct.id, Map.put(c, "kind", "earning"))
  end)

  name = (emp.user && emp.user.name) || emp.employee_code
  IO.puts("   ₹#{monthly_ctc}/mo · #{name} (joined #{emp.date_of_joining})")
end)

# ---------- 2. Generate retroactive monthly pay runs ----------

# Earliest joining date in the team
earliest =
  employees
  |> Enum.map(& &1.date_of_joining)
  |> Enum.reject(&is_nil/1)
  |> Enum.min(Date)

# Last completed month — today is May 8 2026 → April 2026
today = Date.utc_today()
last_completed_month_end =
  if today.month == 1 do
    Date.new!(today.year - 1, 12, 31)
  else
    last_day = :calendar.last_day_of_the_month(today.year, today.month - 1)
    Date.new!(today.year, today.month - 1, last_day)
  end

IO.puts("")
IO.puts(">> Generating monthly pay runs from #{earliest} → #{last_completed_month_end}")

# Walk by month
defmodule MonthWalker do
  def each(%Date{} = from, %Date{} = upto, fun) do
    walk(Date.new!(from.year, from.month, 1), upto, fun)
  end

  defp walk(%Date{} = current, upto, fun) do
    if Date.compare(current, upto) == :gt do
      :ok
    else
      last_day = :calendar.last_day_of_the_month(current.year, current.month)
      period_end = Date.new!(current.year, current.month, last_day)

      if Date.compare(period_end, upto) == :gt do
        :ok
      else
        fun.(current, period_end)
        next = next_month(current)
        walk(next, upto, fun)
      end
    end
  end

  defp next_month(%Date{year: y, month: 12}), do: Date.new!(y + 1, 1, 1)
  defp next_month(%Date{year: y, month: m}), do: Date.new!(y, m + 1, 1)
end

run_count = :counters.new(1, [])
slip_count = :counters.new(1, [])

MonthWalker.each(earliest, last_completed_month_end, fn period_start, period_end ->
  # Skip if a run for this exact period already exists
  existing =
    Repo.one(
      from(r in PayRun,
        where:
          r.company_id == ^company.id and r.period_start == ^period_start and
            r.period_end == ^period_end,
        limit: 1
      )
    )

  run =
    case existing do
      nil ->
        {:ok, r} =
          P.create_pay_run(scope, %{period_start: period_start, period_end: period_end})

        r

      r ->
        # If it's locked, leave alone; if draft, regenerate
        r
    end

  if run.status == "draft" do
    {:ok, _} = P.generate_payslips(scope, run)

    # Lock so it's a "finalized" historical record
    {:ok, _} = P.lock_pay_run(scope, run)
  end

  payslips_for_run =
    Repo.aggregate(from(p in Payroll.Payroll.Payslip, where: p.pay_run_id == ^run.id), :count, :id)

  :counters.add(run_count, 1, 1)
  :counters.add(slip_count, 1, payslips_for_run)

  IO.puts(
    "   #{Calendar.strftime(period_start, "%b %Y")} · #{payslips_for_run} payslip(s) · #{run.status}"
  )
end)

IO.puts("")
IO.puts(">> Done")
IO.puts("   Pay runs: #{:counters.get(run_count, 1)}")
IO.puts("   Payslips: #{:counters.get(slip_count, 1)}")
