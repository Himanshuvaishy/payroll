{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.Company

company = Repo.get_by!(Company, slug: "the-salad-house")
IO.puts("Company: #{company.name} (id=#{company.id})")

email = "admin@thesaladhouse.com"
name = "Admin"
password = "Admin@2026"

case Accounts.get_user_by_email(email) do
  nil ->
    {:ok, user} =
      Accounts.register_user(%{
        "name" => name,
        "email" => email,
        "password" => password
      })

    {:ok, _membership} = Accounts.add_membership(company.id, user.id, "admin")

    IO.puts("==> Created admin user id=" <> to_string(user.id))
    IO.puts("==> Email: " <> user.email)
    IO.puts("==> Name: " <> user.name)
    IO.puts("==> Role: admin")
    IO.puts("==> Company: " <> company.name)

  existing ->
    IO.puts("User already exists (id=" <> to_string(existing.id) <> "). Ensuring admin membership...")

    case Repo.get_by(Payroll.Accounts.Membership, user_id: existing.id, company_id: company.id) do
      nil ->
        {:ok, _} = Accounts.add_membership(company.id, existing.id, "admin")
        IO.puts("==> Membership created with role=admin")

      m ->
        IO.puts("==> Existing membership role=" <> m.role <> ", active=" <> to_string(m.active))
    end
end

# Summary
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT u.id, u.email, u.name, m.role
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE m.company_id = $1 AND m.active = true AND m.role IN ('owner','admin')
    ORDER BY u.id
  """, [company.id])

IO.puts("")
IO.puts("All admins/owners on " <> company.name <> ":")
Enum.each(rows, fn [id, email, name, role] ->
  IO.puts("  id=" <> to_string(id) <> " " <> role <> "  " <> email <> "  (" <> name <> ")")
end)
