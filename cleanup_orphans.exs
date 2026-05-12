{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo

{:ok, %{rows: rows}} = Repo.query("""
  SELECT u.id, COALESCE(u.email, ''), COALESCE(u.name, '')
  FROM users u
  LEFT JOIN memberships m ON m.user_id = u.id
  WHERE m.id IS NULL
""")

IO.puts("Orphan users (no membership):")
Enum.each(rows, fn [id, email, name] ->
  IO.puts("  id=" <> to_string(id) <> " email=" <> email <> " name=" <> name)
end)

orphan_ids = Enum.map(rows, fn [id, _, _] -> id end)

if orphan_ids != [] do
  Repo.query!("DELETE FROM users WHERE id = ANY($1)", [orphan_ids])
  IO.puts("Deleted " <> to_string(length(orphan_ids)) <> " orphan users")
end

{:ok, %{rows: [[u]]}} = Repo.query("SELECT count(*) FROM users")
{:ok, %{rows: [[e]]}} = Repo.query("SELECT count(*) FROM employees WHERE company_id = 1")
{:ok, %{rows: [[m]]}} = Repo.query("SELECT count(*) FROM memberships WHERE company_id = 1")
{:ok, %{rows: [[l]]}} = Repo.query("SELECT count(*) FROM leave_requests")
IO.puts("After cleanup: users=" <> to_string(u) <> " employees=" <> to_string(e) <> " memberships=" <> to_string(m) <> " leaves=" <> to_string(l))
