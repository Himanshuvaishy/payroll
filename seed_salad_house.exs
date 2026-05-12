{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.{Company}
alias Payroll.Attendance.{LeaveType, LeaveRequest}
alias Payroll.HR.Employee

company = Repo.get_by!(Company, slug: "the-salad-house")
IO.puts("Company: #{company.name} (id=#{company.id})")

cl = Repo.get_by!(LeaveType, company_id: company.id, code: "CL")
sl = Repo.get_by!(LeaveType, company_id: company.id, code: "SL")
IO.puts("Leave types: CL=#{cl.id} SL=#{sl.id}")

# ---------- helpers ----------
create_user_if_contact = fn name, email, phone ->
  cond do
    is_binary(email) and email != "" ->
      attrs = %{"name" => name, "email" => email, "password" => "Welcome2026!"}
      attrs = if is_binary(phone) and phone != "", do: Map.put(attrs, "phone", phone), else: attrs

      case Accounts.register_user(attrs) do
        {:ok, u} -> u
        {:error, cs} ->
          IO.puts("  WARN user create failed for #{name}: #{inspect(cs.errors)}")
          nil
      end

    is_binary(phone) and phone != "" ->
      case Accounts.register_user(%{"name" => name, "phone" => phone}) do
        {:ok, u} -> u
        {:error, cs} ->
          IO.puts("  WARN user create failed for #{name}: #{inspect(cs.errors)}")
          nil
      end

    true ->
      nil
  end
end

create_employee = fn name, email, phone, doj, shift, code, role ->
  user = create_user_if_contact.(name, email, phone)

  if user do
    case Accounts.add_membership(company.id, user.id, role) do
      {:ok, _} -> :ok
      {:error, cs} -> IO.puts("  WARN membership failed: #{inspect(cs.errors)}")
    end
  end

  attrs = %{
    company_id: company.id,
    user_id: user && user.id,
    employee_code: code,
    date_of_joining: doj,
    shift: shift,
    status: "active"
  }

  case %Employee{} |> Employee.changeset(attrs) |> Repo.insert() do
    {:ok, emp} ->
      uid = (user && to_string(user.id)) || "-"
      IO.puts("  OK #{code} #{String.pad_trailing(name, 24)} doj=#{doj} shift=#{shift} role=#{role} user_id=#{uid}")
      emp
    {:error, cs} ->
      IO.puts("  ERR employee #{name}: #{inspect(cs.errors)}")
      nil
  end
end

# ---------- employees ----------
IO.puts("\n=== Creating 15 employees ===")

emps = %{
  "Vinod"   => create_employee.("Vinod Singh Koranga", "virajkoranga00@gmail.com",      "+917409666736", ~D[2025-04-28], "evening", "TSH-001", "manager"),
  "Atul"    => create_employee.("Atul",                nil,                              nil,            ~D[2026-03-12], "morning", "TSH-002", "employee"),
  "Nandini" => create_employee.("Nandani Thapa",       "thapanandani5@gmail.com",        "+917983600376", ~D[2025-07-29], "morning", "TSH-003", "manager"),
  "Om"      => create_employee.("Om",                  "om.yadav.2002@gmail.com",        "+918527718308", ~D[2026-04-13], "morning", "TSH-004", "hr"),
  "Ravi"    => create_employee.("Ravi",                "ravishankarthakur248@gmail.com", "+918920627060", ~D[2025-11-07], "morning", "TSH-005", "employee"),
  "Arbaz"   => create_employee.("Arbaz Ali",           "arbazalisgl@gmail.com",          "+916287338719", ~D[2025-09-23], "morning", "TSH-006", "employee"),
  "Barjhan" => create_employee.("Barjan",              "barjahanhossain6@gmail.com",     "+918927461523", ~D[2025-11-07], "morning", "TSH-007", "employee"),
  "Kritika" => create_employee.("Kritika",             nil,                              nil,            ~D[2026-03-16], "morning", "TSH-008", "employee"),
  "Hanif"   => create_employee.("Hanif",               "sakeelkhan70898@gmail.com",      "+919991453763", ~D[2025-05-10], "morning", "TSH-009", "employee"),
  "Dilbar"  => create_employee.("Dilbar Islam",        "dilbar8436@gmail.com",           "+917478143419", ~D[2025-10-02], "evening", "TSH-010", "employee"),
  "Chirag"  => create_employee.("Chirag",              "chiragwalecha4@gmail.com",       "+919350631962", ~D[2025-12-01], "evening", "TSH-011", "employee"),
  "Manav"   => create_employee.("Manav",               nil,                              nil,            ~D[2026-04-03], "evening", "TSH-012", "employee"),
  "Anubhav" => create_employee.("Anubhav",             "anubhavdubey2305@gmail.com",     "+917395074904", ~D[2026-04-27], "morning", "TSH-013", "employee"),
  "Himanshu"=> create_employee.("Himanshu",            "vaishhimanshu83170@gmail.com",   "+918317041667", ~D[2026-04-27], "morning", "TSH-014", "employee"),
  "Suraj"   => create_employee.("Suraj",               "kmrsuraj2111@gmail.com",         "+919905441238", ~D[2026-05-04], "morning", "TSH-015", "employee")
}

# ---------- leaves ----------
IO.puts("\n=== Creating leave requests ===")

leaves = [
  # Vinod (13 total)
  {"Vinod",   ~D[2025-09-22], ~D[2025-09-22], "1",   sl, "Sick Leave"},
  {"Vinod",   ~D[2025-09-23], ~D[2025-09-23], "1",   sl, "Sick Leave"},
  {"Vinod",   ~D[2025-10-22], ~D[2025-10-25], "4",   cl, "Leave"},
  {"Vinod",   ~D[2025-12-09], ~D[2025-12-09], "1",   sl, "Came late, not well, left"},
  {"Vinod",   ~D[2025-12-10], ~D[2025-12-15], "6",   cl, "Family emergency"},

  # Hanif (18.5 total)
  {"Hanif",   ~D[2025-07-10], ~D[2025-07-10], "1",   sl, "Sick leave"},
  {"Hanif",   ~D[2025-07-21], ~D[2025-07-23], "3",   cl, "Family emergency"},
  {"Hanif",   ~D[2025-09-08], ~D[2025-09-11], "4",   cl, "Family emergency"},
  {"Hanif",   ~D[2025-10-07], ~D[2025-10-07], "0.5", cl, "Sister's mother-in-law passed away, left after morning"},
  {"Hanif",   ~D[2025-10-31], ~D[2025-10-31], "1",   cl, "Casual leave - family"},
  {"Hanif",   ~D[2025-11-07], ~D[2025-11-07], "0.5", cl, "Worked in morning, left"},
  {"Hanif",   ~D[2025-11-28], ~D[2025-11-29], "2",   cl, "Family wedding"},
  {"Hanif",   ~D[2025-12-25], ~D[2025-12-25], "1",   cl, "Family issue, left at 11"},
  {"Hanif",   ~D[2026-02-09], ~D[2026-02-09], "1",   cl, "Kids school admission"},
  {"Hanif",   ~D[2026-02-26], ~D[2026-02-26], "1",   cl, "Family Emergency"},
  {"Hanif",   ~D[2026-03-20], ~D[2026-03-20], "0.5", cl, "Left at 12, Id shopping"},
  {"Hanif",   ~D[2026-03-21], ~D[2026-03-21], "1",   cl, "Id"},
  {"Hanif",   ~D[2026-04-18], ~D[2026-04-18], "1",   cl, "Family Wedding"},
  {"Hanif",   ~D[2026-04-20], ~D[2026-04-20], "1",   cl, "Family Wedding"},

  # Nandini (23 total = 16+7)
  {"Nandini", ~D[2025-08-12], ~D[2025-08-12], "1",   sl, "Sick leave"},
  {"Nandini", ~D[2025-09-16], ~D[2025-09-16], "1",   sl, "Sick Leave"},
  {"Nandini", ~D[2025-10-16], ~D[2025-10-16], "0.5", sl, "Half day, medical checkup"},
  {"Nandini", ~D[2025-10-23], ~D[2025-10-23], "1",   sl, "Sick Leave"},
  {"Nandini", ~D[2025-11-14], ~D[2025-11-14], "1",   sl, "Not well"},
  {"Nandini", ~D[2025-12-02], ~D[2025-12-09], "8",   cl, "Hometown visit"},
  {"Nandini", ~D[2025-12-29], ~D[2025-12-29], "1",   sl, "Not well"},
  {"Nandini", ~D[2026-02-07], ~D[2026-02-07], "1",   cl, "Family Emergency"},
  {"Nandini", ~D[2026-03-18], ~D[2026-03-18], "0.5", sl, "Left at 12, not well"},
  {"Nandini", ~D[2026-03-19], ~D[2026-03-19], "1",   sl, "Not well"},
  {"Nandini", ~D[2026-04-29], ~D[2026-05-05], "7",   cl, "Hometown visit"},

  # Arbaz (5 total)
  {"Arbaz",   ~D[2025-12-19], ~D[2025-12-20], "2",   sl, "Not well"},
  {"Arbaz",   ~D[2026-03-21], ~D[2026-03-21], "1",   cl, "Id"},
  {"Arbaz",   ~D[2026-04-01], ~D[2026-04-01], "1",   sl, "Not well"},
  {"Arbaz",   ~D[2026-04-11], ~D[2026-04-11], "1",   cl, "Personal Work"},

  # Ravi (6.5 total)
  {"Ravi",    ~D[2025-12-30], ~D[2025-12-30], "1",   cl, "Personal work, pre approved"},
  {"Ravi",    ~D[2026-01-09], ~D[2026-01-09], "1",   sl, "Not well"},
  {"Ravi",    ~D[2026-02-02], ~D[2026-02-02], "0.5", sl, "Came for work, left at 12, not well"},
  {"Ravi",    ~D[2026-02-03], ~D[2026-02-03], "1",   sl, "Not well"},
  {"Ravi",    ~D[2026-02-09], ~D[2026-02-09], "1",   cl, "Brother not well"},
  {"Ravi",    ~D[2026-02-25], ~D[2026-02-25], "1",   sl, "Not well"},
  {"Ravi",    ~D[2026-03-28], ~D[2026-03-28], "1",   cl, "Brother not well"},

  # Dilbar (32 total)
  {"Dilbar",  ~D[2026-01-23], ~D[2026-01-23], "1",   cl, "Death in neighbourhood"},
  {"Dilbar",  ~D[2026-02-11], ~D[2026-02-11], "1",   sl, "Not well"},
  {"Dilbar",  ~D[2026-03-21], ~D[2026-03-21], "1",   cl, "Id"},
  {"Dilbar",  ~D[2026-04-06], ~D[2026-05-03], "29",  cl, "Bengal voting"},

  # Barjhan (~18.5 total; 27th date ambiguous, skipped)
  {"Barjhan", ~D[2026-03-21], ~D[2026-03-21], "1",   cl, "Id"},
  {"Barjhan", ~D[2026-04-18], ~D[2026-05-04], "17.5",cl, "Hometown visit"},

  # Chirag (4 total)
  {"Chirag",  ~D[2026-02-09], ~D[2026-02-09], "1",   sl, "Not well"},
  {"Chirag",  ~D[2026-03-21], ~D[2026-03-21], "1",   cl, "Personal Work"},
  {"Chirag",  ~D[2026-03-31], ~D[2026-03-31], "1",   cl, "Dad not well"},
  {"Chirag",  ~D[2026-04-20], ~D[2026-04-20], "1",   cl, "Family Emergency"},

  # Kritika (1 total)
  {"Kritika", ~D[2026-03-27], ~D[2026-03-27], "1",   cl, "Last day of navratra"},

  # Atul (0.5 total)
  {"Atul",    ~D[2026-04-22], ~D[2026-04-22], "0.5", cl, "Half day - College Trail"},

  # Manav (3 total)
  {"Manav",   ~D[2026-04-08], ~D[2026-04-08], "1",   cl, "Father met with an accident, left at 7"},
  {"Manav",   ~D[2026-04-09], ~D[2026-04-09], "1",   sl, "Father not well"},
  {"Manav",   ~D[2026-04-21], ~D[2026-04-21], "1",   cl, "Family Wedding"}
]

{ok_count, err_count} =
  Enum.reduce(leaves, {0, 0}, fn {ename, sd, ed, days, lt, reason}, {ok, err} ->
    emp = Map.get(emps, ename)

    if is_nil(emp) do
      IO.puts("  SKIP leave for unknown employee #{ename}")
      {ok, err + 1}
    else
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
        {:ok, _} -> {ok + 1, err}
        {:error, cs} ->
          IO.puts("  ERR leave #{ename} #{sd}: #{inspect(cs.errors)}")
          {ok, err + 1}
      end
    end
  end)

IO.puts("\nLeaves: #{ok_count} created, #{err_count} errors")

# ---------- summary ----------
{:ok, %{rows: [[u]]}} = Repo.query("SELECT count(*) FROM users")
{:ok, %{rows: [[m]]}} = Repo.query("SELECT count(*) FROM memberships WHERE company_id = $1", [company.id])
{:ok, %{rows: [[e]]}} = Repo.query("SELECT count(*) FROM employees WHERE company_id = $1", [company.id])
{:ok, %{rows: [[l]]}} = Repo.query("SELECT count(*) FROM leave_requests")

IO.puts("\n========================================")
IO.puts("SUMMARY")
IO.puts("  users        : #{u}")
IO.puts("  memberships  : #{m} (company_id=#{company.id})")
IO.puts("  employees    : #{e} (company_id=#{company.id})")
IO.puts("  leaves       : #{l}")
IO.puts("========================================")
