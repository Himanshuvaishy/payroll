{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.{Company, Membership, User}
alias Payroll.HR.Employee
alias Payroll.Attendance.{AttendanceLog, LeaveRequest}
alias Payroll.Reimbursements.Claim
import Ecto.Query

company = Repo.get_by!(Company, slug: "the-salad-house")
IO.puts("Company: #{company.name} (id=#{company.id})")

# ----------------------------------------------------------------
# 1. Promote Divya (phone +919910074374) to OWNER role.
#    Also: remove her auto-provisioned Employee record so she sees the
#    owner dashboard (which is company-wide, not personal attendance).
# ----------------------------------------------------------------
divya = Repo.get_by(User, phone: "+919910074374")

cond do
  is_nil(divya) ->
    IO.puts("ERROR: no user with phone +919910074374 — aborting")
    System.halt(1)

  true ->
    IO.puts("Found Divya: id=#{divya.id} name=#{divya.name || "(no name)"}")

    # Update her membership to owner
    case Repo.get_by(Membership, user_id: divya.id, company_id: company.id) do
      nil ->
        IO.puts("  no membership found — creating as owner")

        {:ok, _} =
          %Membership{}
          |> Membership.changeset(%{
            user_id: divya.id,
            company_id: company.id,
            role: "owner",
            active: true
          })
          |> Repo.insert()

      m ->
        if m.role != "owner" do
          {:ok, _} =
            m
            |> Ecto.Changeset.change(role: "owner", active: true)
            |> Repo.update()

          IO.puts("  membership role changed: #{m.role} -> owner")
        else
          IO.puts("  membership already role=owner")
        end
    end

    # Remove her auto-provisioned Employee record + any attendance/leaves/claims
    divya_emps =
      from(e in Employee,
        where: e.user_id == ^divya.id and e.company_id == ^company.id
      )
      |> Repo.all()

    Enum.each(divya_emps, fn emp ->
      {a, _} = Repo.delete_all(from(a in AttendanceLog, where: a.employee_id == ^emp.id))
      {l, _} = Repo.delete_all(from(l in LeaveRequest, where: l.employee_id == ^emp.id))
      {c, _} = Repo.delete_all(from(c in Claim, where: c.employee_id == ^emp.id))
      Repo.delete!(emp)

      IO.puts(
        "  deleted Employee #{emp.employee_code} (attendance=#{a}, leaves=#{l}, claims=#{c})"
      )
    end)

    if divya_emps == [] do
      IO.puts("  no employee record for Divya — already owner-only")
    end
end

# ----------------------------------------------------------------
# 2. Remove admin@thesaladhouse.com — the third admin we no longer want.
# ----------------------------------------------------------------
admin_user = Repo.get_by(User, email: "admin@thesaladhouse.com")

if admin_user do
  IO.puts("\nRemoving admin@thesaladhouse.com (id=#{admin_user.id})...")

  # Delete employee records + their dependent data
  admin_emps =
    from(e in Employee, where: e.user_id == ^admin_user.id)
    |> Repo.all()

  Enum.each(admin_emps, fn emp ->
    Repo.delete_all(from(a in AttendanceLog, where: a.employee_id == ^emp.id))
    Repo.delete_all(from(l in LeaveRequest, where: l.employee_id == ^emp.id))
    Repo.delete_all(from(c in Claim, where: c.employee_id == ^emp.id))
    Repo.delete!(emp)
    IO.puts("  deleted Employee #{emp.employee_code}")
  end)

  # Delete memberships
  {m, _} = Repo.delete_all(from(m in Membership, where: m.user_id == ^admin_user.id))
  IO.puts("  deleted #{m} membership(s)")

  Repo.delete!(admin_user)
  IO.puts("  deleted user")
else
  IO.puts("\nadmin@thesaladhouse.com — already removed")
end

# ----------------------------------------------------------------
# Verification
# ----------------------------------------------------------------
{:ok, %{rows: admin_rows}} =
  Repo.query("""
    SELECT u.id, COALESCE(u.email, '—'), COALESCE(u.name, ''),
           COALESCE(u.phone, ''), m.role
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE m.company_id = $1 AND m.active = true AND m.role IN ('owner','admin')
    ORDER BY m.role, u.id
  """, [company.id])

IO.puts("\nAdmins/Owners on #{company.name} after changes:")
Enum.each(admin_rows, fn [id, email, name, phone, role] ->
  IO.puts(
    "  id=#{id}  #{String.pad_trailing(role, 6)}  " <>
      "#{String.pad_trailing(name, 14)}  email=#{String.pad_trailing(email, 32)}  phone=#{phone}"
  )
end)

{:ok, %{rows: [[emp_count]]}} =
  Repo.query("SELECT count(*) FROM employees WHERE company_id = $1", [company.id])

IO.puts("\nTotal employees on payroll: #{emp_count}")
