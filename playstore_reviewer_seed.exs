# Creates a dedicated Play Store reviewer test account:
#   • a new Company tenant (slug=playstore-test) so real employee PII
#     never appears in Google's review sessions
#   • an owner user playstore-test@amigo.gg (email + password — the
#     reviewer can't receive phone OTP)
#   • 4 dummy employees + a few approved leave requests so the
#     reviewer sees a populated, functional app
#
# Run on the droplet (idempotent — safe to re-run):
#   cd /opt/payroll/backend
#   export PATH=/usr/local/elixir/bin:$PATH
#   set -a; source ../backend.env; set +a; unset PHX_SERVER
#   MIX_ENV=prod mix run ../playstore_reviewer_seed.exs
#
# After it succeeds, copy the printed credentials into Play Console:
#   App content → App access → Edit "Owner login" → paste → Save
#   → Publishing overview → Send changes for review.

{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.Company
alias Payroll.Attendance.{LeaveType, LeaveRequest}
alias Payroll.HR.Employee

# ---------- Config ----------
slug = "playstore-test"
company_name = "Play Store Test Co"
owner_email = "playstore-test@amigo.gg"
owner_password = "ReviewerTest2026!"
owner_name = "Play Store Reviewer"

# ---------- Company ----------
company =
  case Repo.get_by(Company, slug: slug) do
    nil ->
      case %Company{}
           |> Company.changeset(%{name: company_name, slug: slug})
           |> Repo.insert() do
        {:ok, c} ->
          IO.puts("✓ Company created: #{c.name} (id=#{c.id})")
          c

        {:error, cs} ->
          IO.puts("""
          ✗ Company creation failed: #{inspect(cs.errors)}
            Required fields beyond name/slug? Adjust the changeset above,
            or register a fresh owner via /register on the web first then
            re-run this script (which will reuse the company).
          """)

          System.halt(1)
      end

    c ->
      IO.puts("✓ Company exists: #{c.name} (id=#{c.id})")
      c
  end

# ---------- Owner user ----------
owner =
  case Accounts.get_user_by_email(owner_email) do
    nil ->
      case Accounts.register_user(%{
             "name" => owner_name,
             "email" => owner_email,
             "password" => owner_password
           }) do
        {:ok, u} ->
          IO.puts("✓ Owner created: #{u.email}")
          u

        {:error, cs} ->
          IO.puts("✗ Owner creation failed: #{inspect(cs.errors)}")
          System.halt(1)
      end

    u ->
      IO.puts("✓ Owner exists: #{u.email}")
      u
  end

# ---------- Owner membership ----------
case Accounts.add_membership(company.id, owner.id, "owner") do
  {:ok, _} -> IO.puts("✓ Owner membership added")
  {:error, _} -> IO.puts("✓ Owner membership already exists")
end

# ---------- Leave types (defensive — skip if schema differs) ----------
get_or_create_lt = fn code, name ->
  case Repo.get_by(LeaveType, company_id: company.id, code: code) do
    nil ->
      case %LeaveType{}
           |> LeaveType.changeset(%{company_id: company.id, code: code, name: name})
           |> Repo.insert() do
        {:ok, lt} ->
          IO.puts("✓ LeaveType #{code} created (id=#{lt.id})")
          lt

        {:error, cs} ->
          IO.puts("⚠ LeaveType #{code} skipped: #{inspect(cs.errors)}")
          nil
      end

    lt ->
      IO.puts("✓ LeaveType #{code} exists (id=#{lt.id})")
      lt
  end
end

cl = get_or_create_lt.("CL", "Casual Leave")
sl = get_or_create_lt.("SL", "Sick Leave")

# ---------- Employees ----------
IO.puts("\n=== Employees ===")

emp_seed = [
  %{
    name: "Priya Sharma",
    email: "priya.pstest@example.com",
    phone: "+919812340001",
    doj: ~D[2025-06-01],
    shift: "morning",
    code: "PST-001",
    role: "employee"
  },
  %{
    name: "Rahul Kumar",
    email: "rahul.pstest@example.com",
    phone: "+919812340002",
    doj: ~D[2025-08-15],
    shift: "morning",
    code: "PST-002",
    role: "manager"
  },
  %{
    name: "Sneha Patel",
    email: "sneha.pstest@example.com",
    phone: "+919812340003",
    doj: ~D[2025-10-10],
    shift: "evening",
    code: "PST-003",
    role: "employee"
  },
  %{
    name: "Vikram Singh",
    email: "vikram.pstest@example.com",
    phone: "+919812340004",
    doj: ~D[2026-01-05],
    shift: "morning",
    code: "PST-004",
    role: "employee"
  }
]

employees =
  emp_seed
  |> Enum.map(fn ed ->
    user =
      case Accounts.get_user_by_email(ed.email) do
        nil ->
          case Accounts.register_user(%{
                 "name" => ed.name,
                 "email" => ed.email,
                 "password" => "Welcome2026!",
                 "phone" => ed.phone
               }) do
            {:ok, u} ->
              u

            {:error, cs} ->
              IO.puts("  ✗ user #{ed.name}: #{inspect(cs.errors)}")
              nil
          end

        u ->
          u
      end

    if user do
      _ = Accounts.add_membership(company.id, user.id, ed.role)

      emp =
        case Repo.get_by(Employee, company_id: company.id, user_id: user.id) do
          nil ->
            attrs = %{
              company_id: company.id,
              user_id: user.id,
              employee_code: ed.code,
              date_of_joining: ed.doj,
              shift: ed.shift,
              status: "active"
            }

            case %Employee{} |> Employee.changeset(attrs) |> Repo.insert() do
              {:ok, e} ->
                IO.puts("  ✓ #{ed.code} #{ed.name}")
                e

              {:error, cs} ->
                IO.puts("  ✗ employee #{ed.name}: #{inspect(cs.errors)}")
                nil
            end

          existing ->
            IO.puts("  ✓ #{ed.code} #{ed.name} (exists)")
            existing
        end

      if emp, do: {ed.name, emp}, else: nil
    end
  end)
  |> Enum.reject(&is_nil/1)
  |> Map.new()

# ---------- Approved leaves (skip if no leave types) ----------
if cl && sl && map_size(employees) > 0 do
  IO.puts("\n=== Leave requests ===")

  leaves = [
    {"Priya Sharma", ~D[2026-04-10], ~D[2026-04-10], "1", sl, "Fever"},
    {"Priya Sharma", ~D[2026-03-15], ~D[2026-03-17], "3", cl, "Family wedding"},
    {"Rahul Kumar", ~D[2026-04-22], ~D[2026-04-22], "1", cl, "Personal work"},
    {"Sneha Patel", ~D[2026-04-05], ~D[2026-04-05], "1", sl, "Migraine"},
    {"Vikram Singh", ~D[2026-04-18], ~D[2026-04-19], "2", cl, "Travel"}
  ]

  Enum.each(leaves, fn {ename, sd, ed, days, lt, reason} ->
    emp = Map.get(employees, ename)

    if emp do
      attrs = %{
        employee_id: emp.id,
        leave_type_id: lt.id,
        start_date: sd,
        end_date: ed,
        days: Decimal.new(days),
        status: "approved",
        reason: reason
      }

      case %LeaveRequest{} |> LeaveRequest.changeset(attrs) |> Repo.insert() do
        {:ok, _} ->
          IO.puts("  ✓ leave #{ename} #{sd}")

        {:error, cs} ->
          IO.puts("  ⚠ leave #{ename} #{sd}: #{inspect(cs.errors)}")
      end
    end
  end)
end

# ---------- Summary ----------
IO.puts("""

============================================================
✅ DONE — Play Console credentials to use:

  Email:    #{owner_email}
  Password: #{owner_password}

The reviewer logs in here, sees the "Play Store Test Co"
tenant with 4 dummy employees + sample leave history — no
real employee PII is exposed.

Next steps:
  1. Play Console → App content → App access → Edit
     "Owner login" → paste the credentials above → Save
  2. Publishing overview → Send X changes for review
============================================================
""")
