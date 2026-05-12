# One-off import: wipe The Salad House and reseed with real data.
# Run on droplet: MIX_ENV=prod mix run scripts/import_tsh.exs

import Ecto.Query
alias Payroll.Repo
alias Payroll.Accounts
alias Payroll.Accounts.{Company, Membership}
alias Payroll.HR.Employee
alias Payroll.Attendance.{LeaveType, LeaveRequest}

# ---------- 1. Find / create the company ----------

company =
  case Repo.get_by(Company, name: "The Salad House") do
    nil ->
      {:ok, c} =
        Accounts.create_company(%{
          name: "The Salad House",
          slug: "the-salad-house"
        })

      c

    c ->
      c
  end

company_id = company.id
IO.puts(">> Company id: #{company_id}")

# ---------- 2. Wipe existing TSH data ----------

employee_ids =
  from(e in Employee, where: e.company_id == ^company_id, select: e.id) |> Repo.all()

user_ids =
  from(m in Membership, where: m.company_id == ^company_id, select: m.user_id)
  |> Repo.all()
  |> Enum.uniq()

IO.puts(">> Wiping #{length(employee_ids)} employees, #{length(user_ids)} users")

if employee_ids != [] do
  for table <- [
        "tax_items",
        "tax_declarations",
        "payslips",
        "salaries",
        "reimbursements",
        "attendance_logs",
        "leave_requests"
      ] do
    try do
      Repo.query!("DELETE FROM #{table} WHERE employee_id = ANY($1)", [employee_ids])
    rescue
      _ -> IO.puts("   (skipped #{table} — does not exist)")
    end
  end
end

Repo.query!("DELETE FROM employees WHERE company_id = $1", [company_id])
Repo.query!("DELETE FROM invitations WHERE company_id = $1", [company_id])
Repo.query!("DELETE FROM memberships WHERE company_id = $1", [company_id])
Repo.query!("DELETE FROM pay_runs WHERE company_id = $1", [company_id])

for uid <- user_ids do
  unless Repo.exists?(from(m in Membership, where: m.user_id == ^uid)) do
    # Tolerant deletes (some tables may not exist on every deployment)
    for tbl <- ["notifications", "password_reset_tokens", "documents"] do
      try do
        Repo.query!("DELETE FROM #{tbl} WHERE user_id = $1", [uid])
      rescue
        _ -> :ok
      end
    end

    Repo.query!("DELETE FROM users WHERE id = $1", [uid])
  end
end

# ---------- 3. Ensure CL leave type ----------

cl_type =
  case Repo.get_by(LeaveType, company_id: company_id, code: "CL") do
    nil ->
      {:ok, lt} =
        %LeaveType{}
        |> LeaveType.changeset(%{
          "company_id" => company_id,
          "name" => "Casual Leave",
          "code" => "CL"
        })
        |> Repo.insert()

      lt

    lt ->
      lt
  end

IO.puts(">> CL leave_type id: #{cl_type.id}")

# ---------- 4. Create Shashank as owner ----------

{:ok, shashank} =
  Accounts.register_user(%{
    "email" => "shashank@thesaladhouse.com",
    "name" => "Shashank",
    "password" => "ChangeMe2026!"
  })

{:ok, _} = Accounts.add_membership(company_id, shashank.id, "owner")
IO.puts(">> Owner created: shashank@thesaladhouse.com / ChangeMe2026!")

# ---------- 5. Helpers ----------

defmodule Helper do
  alias Payroll.Repo
  alias Payroll.Accounts
  alias Payroll.HR.Employee
  alias Payroll.Attendance.LeaveRequest

  def add_employee(attrs, company_id) do
    # Fall back to a placeholder email when neither email nor phone is given,
    # so the User changeset's "email or phone required" rule is satisfied.
    fallback_email =
      if (is_nil(attrs[:email]) or attrs[:email] == "") and
           (is_nil(attrs[:phone]) or attrs[:phone] == "") do
        slug =
          attrs.name
          |> String.downcase()
          |> String.replace(~r/[^a-z0-9]+/, ".")
          |> String.trim(".")

        "#{slug}@thesaladhouse.local"
      end

    user_attrs =
      %{
        "name" => attrs.name,
        "phone" => attrs[:phone],
        "email" => attrs[:email] || fallback_email,
        "password" => "ChangeMe2026!"
      }
      |> Enum.reject(fn {_, v} -> is_nil(v) or v == "" end)
      |> Map.new()

    user =
      case Accounts.register_user(user_attrs) do
        {:ok, u} ->
          u

        {:error, %{errors: errs}} ->
          # If a user already exists with this email or phone, reuse them.
          taken_field =
            cond do
              Keyword.has_key?(errs, :email) and user_attrs["email"] -> {:email, user_attrs["email"]}
              Keyword.has_key?(errs, :phone) and user_attrs["phone"] -> {:phone, user_attrs["phone"]}
              true -> nil
            end

          case taken_field do
            {:email, e} -> Accounts.get_user_by_email(e)
            {:phone, p} -> Accounts.get_user_by_phone(p)
            _ -> raise "Could not register #{attrs.name}: #{inspect(errs)}"
          end
      end

    role =
      case attrs[:designation] do
        "Shift Head" -> "manager"
        "HR" -> "hr"
        _ -> "employee"
      end

    case Accounts.add_membership(company_id, user.id, role) do
      {:ok, _} -> :ok
      {:error, _} -> :ok
    end

    {:ok, emp} =
      %Employee{}
      |> Employee.changeset(%{
        "company_id" => company_id,
        "user_id" => user.id,
        "employee_code" => attrs.code,
        "shift" => attrs.shift,
        "status" => "active",
        "date_of_joining" => attrs.doj
      })
      |> Repo.insert()

    IO.puts("   + #{attrs.name} (##{emp.employee_code}) joined #{attrs.doj}")
    emp
  end

  def add_leave(emp, leave_type_id, %Date{} = start_date, days, reason) do
    end_date =
      if days > 1 do
        Date.add(start_date, trunc(Float.floor(days * 1.0)) - 1)
      else
        start_date
      end

    {:ok, _} =
      %LeaveRequest{}
      |> LeaveRequest.changeset(%{
        "employee_id" => emp.id,
        "leave_type_id" => leave_type_id,
        "start_date" => start_date,
        "end_date" => end_date,
        "days" => Decimal.from_float(days * 1.0),
        "status" => "approved",
        "reason" => reason
      })
      |> Repo.insert()
  end
end

# ---------- 6. Import employees ----------

employees_data = [
  %{name: "Vinod Singh Koranga", code: "TSH-01", shift: "evening", designation: "Shift Head",
    doj: ~D[2025-04-28], email: "virajkoranga00@gmail.com", phone: "+917409666736"},
  %{name: "Hanif", code: "TSH-02", shift: "morning", designation: "Employee",
    doj: ~D[2025-05-10], email: "sakeelkhan70898@gmail.com", phone: "+919991453763"},
  %{name: "Nandani Thapa", code: "TSH-03", shift: "morning", designation: "Shift Head",
    doj: ~D[2025-07-29], email: "thapanandani5@gmail.com", phone: "+917983600376"},
  %{name: "Arbaz Ali", code: "TSH-04", shift: "morning", designation: "Employee",
    doj: ~D[2025-09-23], email: "arbazalisgl@gmail.com", phone: "+916287338719"},
  %{name: "Dilbar Islam", code: "TSH-05", shift: "evening", designation: "Employee",
    doj: ~D[2025-10-02], email: "dilbar8436@gmail.com", phone: "+917478143419"},
  %{name: "Ravi", code: "TSH-06", shift: "morning", designation: "Employee",
    doj: ~D[2025-11-07], email: "ravishankarthakur248@gmail.com", phone: "+918920627060"},
  %{name: "Barjan", code: "TSH-07", shift: "morning", designation: "Employee",
    doj: ~D[2025-11-07], email: "barjahanhossain6@gmail.com", phone: "+918927461523"},
  %{name: "Chirag", code: "TSH-08", shift: "evening", designation: "Employee",
    doj: ~D[2025-12-01], email: "chiragwalecha4@gmail.com", phone: "+919350631962"},
  %{name: "Atul", code: "TSH-09", shift: "morning", designation: "Employee",
    doj: ~D[2026-03-12]},
  %{name: "Kritika", code: "TSH-10", shift: "morning", designation: "Employee",
    doj: ~D[2026-03-16]},
  %{name: "Manav", code: "TSH-11", shift: "evening", designation: "Employee",
    doj: ~D[2026-04-03]},
  %{name: "Om", code: "TSH-12", shift: "morning", designation: "HR",
    doj: ~D[2026-04-13], email: "om.yadav.2002@gmail.com", phone: "+918527718308"},
  %{name: "Anubhav", code: "TSH-13", shift: "morning", designation: "Employee",
    doj: ~D[2026-04-27], email: "anubhavdubey2305@gmail.com", phone: "+917395074904"},
  %{name: "Himanshu", code: "TSH-14", shift: "morning", designation: "Employee",
    doj: ~D[2026-04-27], email: "vaishhimanshu83170@gmail.com", phone: "+918317041667"},
  %{name: "Suraj", code: "TSH-15", shift: "morning", designation: "Employee",
    doj: ~D[2026-05-04], email: "kmrsuraj2111@gmail.com", phone: "+919905441238"}
]

IO.puts(">> Creating employees")
emps = Map.new(employees_data, fn d -> {d.name, Helper.add_employee(d, company_id)} end)

# ---------- 7. Import leaves ----------

# Format: {name, start_date, days, reason}
leaves_data = [
  # Vinod
  {"Vinod Singh Koranga", ~D[2025-09-22], 1.0, "Sick Leave"},
  {"Vinod Singh Koranga", ~D[2025-09-23], 1.0, "Sick Leave"},
  {"Vinod Singh Koranga", ~D[2025-10-22], 4.0, "Leave"},
  {"Vinod Singh Koranga", ~D[2025-12-09], 1.0, "Came late, not well, left"},
  {"Vinod Singh Koranga", ~D[2025-12-10], 6.0, "Family emergency"},

  # Hanif
  {"Hanif", ~D[2025-07-10], 1.0, "Sick leave"},
  {"Hanif", ~D[2025-07-21], 3.0, "Family emergency"},
  {"Hanif", ~D[2025-09-08], 4.0, "Family emergency"},
  {"Hanif", ~D[2025-10-07], 0.5, "Worked till morning, sister's mother-in-law passed away"},
  {"Hanif", ~D[2025-10-31], 1.0, "Casual leave - family"},
  {"Hanif", ~D[2025-11-07], 0.5, "Worked in morning and left"},
  {"Hanif", ~D[2025-11-28], 2.0, "Family wedding"},
  {"Hanif", ~D[2025-12-25], 1.0, "Came for work but left at 11 due to family issue"},
  {"Hanif", ~D[2026-02-09], 1.0, "Kids school admission"},
  {"Hanif", ~D[2026-02-26], 1.0, "Family Emergency"},
  {"Hanif", ~D[2026-03-20], 0.5, "Left at 12, Id shopping"},
  {"Hanif", ~D[2026-03-21], 1.0, "Id"},
  {"Hanif", ~D[2026-04-18], 1.0, "Family Wedding"},
  {"Hanif", ~D[2026-04-20], 1.0, "Family Wedding"},

  # Nandani
  {"Nandani Thapa", ~D[2025-08-12], 1.0, "Sick leave"},
  {"Nandani Thapa", ~D[2025-09-16], 1.0, "Sick Leave"},
  {"Nandani Thapa", ~D[2025-10-16], 0.5, "Half day, medical checkup"},
  {"Nandani Thapa", ~D[2025-10-23], 1.0, "Sick Leave"},
  {"Nandani Thapa", ~D[2025-11-14], 1.0, "Not well"},
  {"Nandani Thapa", ~D[2025-12-02], 8.0, "Hometown visit"},
  {"Nandani Thapa", ~D[2026-01-29], 1.0, "Not well"},
  {"Nandani Thapa", ~D[2026-02-07], 1.0, "Family Emergency"},
  {"Nandani Thapa", ~D[2026-03-18], 0.5, "Left at 12, not well"},
  {"Nandani Thapa", ~D[2026-03-19], 1.0, "Not well"},
  {"Nandani Thapa", ~D[2026-04-29], 7.0, "Hometown visit"},

  # Arbaz
  {"Arbaz Ali", ~D[2025-12-19], 2.0, "Not well"},
  {"Arbaz Ali", ~D[2026-03-21], 1.0, "Id"},
  {"Arbaz Ali", ~D[2026-04-01], 1.0, "Not well"},
  {"Arbaz Ali", ~D[2026-04-11], 1.0, "Personal Work"},

  # Ravi
  {"Ravi", ~D[2025-12-30], 1.0, "Personal work, pre-approved"},
  {"Ravi", ~D[2026-01-09], 1.0, "Not well"},
  {"Ravi", ~D[2026-02-02], 0.5, "Came for work but left at 12, not well"},
  {"Ravi", ~D[2026-02-03], 1.0, "Not well"},
  {"Ravi", ~D[2026-02-09], 1.0, "Brother not well"},
  {"Ravi", ~D[2026-02-25], 1.0, "Not well"},
  {"Ravi", ~D[2026-03-28], 1.0, "Brother not well"},

  # Dilbar
  {"Dilbar Islam", ~D[2026-01-23], 1.0, "Death in neighbourhood"},
  {"Dilbar Islam", ~D[2026-02-11], 1.0, "Not well"},
  {"Dilbar Islam", ~D[2026-03-21], 1.0, "Id"},
  {"Dilbar Islam", ~D[2026-04-06], 29.0, "Bengal voting"},

  # Barjan / Barjhan
  {"Barjan", ~D[2026-03-21], 1.0, "Id"},
  {"Barjan", ~D[2026-04-18], 18.0, "Hometown visit"},

  # Chirag
  {"Chirag", ~D[2026-02-09], 1.0, "Not well"},
  {"Chirag", ~D[2026-03-21], 1.0, "Personal Work"},
  {"Chirag", ~D[2026-03-31], 1.0, "Dad not well"},
  {"Chirag", ~D[2026-04-20], 1.0, "Family Emergency"},

  # Kritika
  {"Kritika", ~D[2026-03-27], 1.0, "Last day of Navratra"},

  # Atul
  {"Atul", ~D[2026-04-22], 0.5, "Half Day - College Trial"},

  # Manav
  {"Manav", ~D[2026-04-08], 1.0, "Came for work, left at 7, father met with an accident"},
  {"Manav", ~D[2026-04-09], 1.0, "Father not well"},
  {"Manav", ~D[2026-04-21], 1.0, "Family Wedding"}
]

IO.puts(">> Importing #{length(leaves_data)} leave records")

for {name, start_date, days, reason} <- leaves_data do
  case Map.get(emps, name) do
    nil ->
      IO.puts("   ! No employee named #{name} — skipping")

    emp ->
      Helper.add_leave(emp, cl_type.id, start_date, days, reason)
  end
end

IO.puts(">> Done")
IO.puts("")
IO.puts("=== LOGIN ===")
IO.puts("Owner: shashank@thesaladhouse.com / ChangeMe2026!")
IO.puts("All employees password: ChangeMe2026!")
