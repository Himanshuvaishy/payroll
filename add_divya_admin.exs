{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.{Accounts, Repo}
alias Payroll.Accounts.{Company, Membership}

company = Repo.get_by!(Company, slug: "the-salad-house")
IO.puts("Company: #{company.name} (id=#{company.id})")

phone = "+919910074374"
name = "Divya"

# Try to find by phone first
user =
  case Accounts.get_user_by_phone(phone) do
    nil ->
      {:ok, u} =
        Accounts.register_user(%{
          "name" => name,
          "phone" => phone
        })

      IO.puts("==> Created user id=" <> to_string(u.id))
      u

    existing ->
      IO.puts("==> User already exists (id=" <> to_string(existing.id) <> "), reusing")
      existing
  end

# Ensure admin membership in The Salad House
case Repo.get_by(Membership, user_id: user.id, company_id: company.id) do
  nil ->
    {:ok, _} = Accounts.add_membership(company.id, user.id, "admin")
    IO.puts("==> Membership created with role=admin")

  m when m.role == "admin" and m.active ->
    IO.puts("==> Already an active admin (role=" <> m.role <> ")")

  m ->
    # Upgrade existing membership to admin + reactivate
    {:ok, _} =
      m
      |> Ecto.Changeset.change(role: "admin", active: true)
      |> Repo.update()
    IO.puts("==> Existing membership upgraded to role=admin (was role=" <> m.role <> ")")
end

# Show final admin list
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT u.id, COALESCE(u.email, '(no email)'), COALESCE(u.phone, ''),
           COALESCE(u.name, ''), m.role
    FROM users u
    JOIN memberships m ON m.user_id = u.id
    WHERE m.company_id = $1 AND m.active = true AND m.role IN ('owner','admin')
    ORDER BY u.id
  """, [company.id])

IO.puts("")
IO.puts("All admins/owners on " <> company.name <> ":")
Enum.each(rows, fn [id, email, phone, name, role] ->
  IO.puts("  id=" <> to_string(id) <>
    "  " <> String.pad_trailing(role, 7) <>
    "  " <> String.pad_trailing(name, 12) <>
    "  email=" <> String.pad_trailing(email, 32) <>
    "  phone=" <> phone)
end)
