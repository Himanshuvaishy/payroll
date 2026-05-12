{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.User
alias Payroll.HR.Employee

# Names from the PDF for employees who had no email/phone, so no User
# record was ever created. We insert a User row with just `name` (no email,
# no phone, no password) — they can't log in, but their name is now
# visible everywhere the UI reads `employee.user.name`.
names = %{
  "TSH-002" => "Atul",
  "TSH-008" => "Kritika",
  "TSH-012" => "Manav"
}

Enum.each(names, fn {code, name} ->
  case Repo.get_by(Employee, employee_code: code, company_id: 1) do
    nil ->
      IO.puts("SKIP: no employee " <> code)

    %{user_id: uid} = emp when not is_nil(uid) ->
      # Already linked — just make sure the name is right
      user = Repo.get!(User, uid)
      cond do
        user.name == name ->
          IO.puts("OK   " <> code <> "  already linked to user_id=" <> to_string(uid) <> " name=" <> name)

        true ->
          {:ok, updated} =
            user
            |> Ecto.Changeset.change(name: name)
            |> Repo.update()
          IO.puts("UPD  " <> code <> "  user_id=" <> to_string(updated.id) <> "  name=" <> updated.name)
      end

    emp ->
      # No user linked — insert one with just a name.
      now = DateTime.utc_now() |> DateTime.truncate(:second)
      {:ok, user} =
        %User{name: name, inserted_at: now, updated_at: now}
        |> Repo.insert()

      {:ok, _} =
        emp
        |> Ecto.Changeset.change(user_id: user.id)
        |> Repo.update()

      IO.puts("NEW  " <> code <> "  new user_id=" <> to_string(user.id) <> "  name=" <> name)
  end
end)

# Verification
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT e.employee_code,
           COALESCE(u.name, '(no name)'),
           COALESCE(u.email, ''),
           COALESCE(u.phone, '')
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = 1
    ORDER BY e.employee_code
  """)

IO.puts("")
IO.puts("All employees on The Salad House:")
Enum.each(rows, fn [code, name, email, phone] ->
  IO.puts("  " <> code <> "  " <> String.pad_trailing(name, 24) <>
    "  email=" <> String.pad_trailing(email, 36) <>
    "  phone=" <> phone)
end)
