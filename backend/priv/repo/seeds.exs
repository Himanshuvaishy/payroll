# Seed data for payroll demo. Idempotent.
# Run: mix run priv/repo/seeds.exs (after sourcing .env)

alias Payroll.{Accounts, HR, Repo}
alias Payroll.Payroll, as: PR
alias Payroll.Payroll.{SalaryStructure, PayComponent}
alias Payroll.Attendance
alias Payroll.Scope
alias Payroll.Accounts.Membership

if Accounts.get_company_by_slug("acme-corp") do
  IO.puts("Acme already seeded; skipping.")
else
  IO.puts("Seeding Acme Corp + admin + 5 employees...")

  {:ok, admin_user} =
    Accounts.register_user(%{
      "email" => "admin@acme.test",
      "password" => "password123",
      "name" => "Anita Admin",
      "phone" => "+91-9000000000"
    })

  {:ok, company} =
    Accounts.create_company(%{
      "name" => "Acme Corp",
      "slug" => "acme-corp",
      "country" => "IN",
      "currency" => "INR",
      "pan" => "AAACA1234A"
    })

  {:ok, admin_membership} = Accounts.add_membership(company.id, admin_user.id, "admin")

  scope = Scope.for(admin_user, company, admin_membership)

  {:ok, eng} = HR.create_department(scope, %{name: "Engineering", code: "ENG"})
  {:ok, _hr} = HR.create_department(scope, %{name: "People Ops", code: "HR"})
  {:ok, sales} = HR.create_department(scope, %{name: "Sales", code: "SLS"})

  {:ok, sde} = HR.create_designation(scope, %{title: "Software Engineer", level: 3})
  {:ok, mgr_des} = HR.create_designation(scope, %{title: "Engineering Manager", level: 5})
  {:ok, _} = HR.create_designation(scope, %{title: "Account Executive", level: 3})

  {:ok, _} = Attendance.upsert_leave_type(scope, %{name: "Casual Leave", code: "CL", annual_quota: 12})
  {:ok, _} = Attendance.upsert_leave_type(scope, %{name: "Sick Leave", code: "SL", annual_quota: 8})
  {:ok, _} = Attendance.upsert_leave_type(scope, %{name: "Earned Leave", code: "EL", annual_quota: 18})

  for {name, date} <- [
        {"Republic Day", ~D[2026-01-26]},
        {"Holi", ~D[2026-03-04]},
        {"Independence Day", ~D[2026-08-15]},
        {"Diwali", ~D[2026-11-08]}
      ] do
    Attendance.add_holiday(scope, %{name: name, date: date})
  end

  employees_data = [
    %{name: "Himanshu Vaishy", email: "himanshu@acme.test", code: "ACM-001", des: mgr_des, dept: eng, ctc: 2_400_000},
    %{name: "Ravi Kumar", email: "ravi@acme.test", code: "ACM-002", des: sde, dept: eng, ctc: 1_400_000},
    %{name: "Priya Sharma", email: "priya@acme.test", code: "ACM-003", des: sde, dept: eng, ctc: 1_200_000},
    %{name: "Arjun Mehta", email: "arjun@acme.test", code: "ACM-004", des: sde, dept: sales, ctc: 1_000_000},
    %{name: "Neha Iyer", email: "neha@acme.test", code: "ACM-005", des: sde, dept: sales, ctc: 950_000}
  ]

  emp_ids =
    Enum.map(employees_data, fn data ->
      {:ok, user} =
        Accounts.register_user(%{
          "email" => data.email,
          "password" => "password123",
          "name" => data.name,
          "phone" => "+91-9000#{:rand.uniform(99999)}"
        })

      {:ok, _} = Accounts.add_membership(company.id, user.id, "employee")

      {:ok, emp} =
        HR.create_employee(scope, %{
          "user_id" => user.id,
          "employee_code" => data.code,
          "date_of_joining" => ~D[2024-01-15],
          "date_of_birth" => ~D[1995-06-20],
          "gender" => "U",
          "pan" => "ABCDE1234F",
          "department_id" => data.dept.id,
          "designation_id" => data.des.id
        })

      ctc_monthly = div(data.ctc, 12)
      basic = div(ctc_monthly * 40, 100)
      hra = div(ctc_monthly * 40, 100)
      special = ctc_monthly - basic - hra
      pf = div(basic * 12, 100)

      {:ok, struct} =
        Repo.insert(
          SalaryStructure.changeset(%SalaryStructure{}, %{
            employee_id: emp.id,
            effective_from: ~D[2024-01-15],
            ctc_annual: Decimal.new(data.ctc),
            currency: "INR"
          })
        )

      for {code, label, kind, amount} <- [
            {"BASIC", "Basic", "earning", basic},
            {"HRA", "House Rent Allowance", "earning", hra},
            {"SPECIAL", "Special Allowance", "earning", special},
            {"PF", "Provident Fund", "deduction", pf}
          ] do
        Repo.insert!(
          PayComponent.changeset(%PayComponent{}, %{
            salary_structure_id: struct.id,
            code: code,
            label: label,
            kind: kind,
            amount: Decimal.new(amount),
            taxable: true
          })
        )
      end

      emp.id
    end)

  today = Date.utc_today()
  last_month_end = Date.beginning_of_month(today) |> Date.add(-1)
  last_month_start = Date.beginning_of_month(last_month_end)

  {:ok, run} =
    PR.create_pay_run(scope, %{period_start: last_month_start, period_end: last_month_end})

  {:ok, _} = PR.generate_payslips(scope, run)

  IO.puts("""

  Seed complete.
    Admin login:    admin@acme.test    / password123
    Employee login: himanshu@acme.test / password123

  Created #{length(emp_ids)} employees + 1 pay run for #{last_month_start}..#{last_month_end}
  """)
end
