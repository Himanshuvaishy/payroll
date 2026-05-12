{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo

{:ok, %{rows: rows}} = Repo.query("""
  SELECT u.id, COALESCE(u.email, '(no email)'), COALESCE(u.name, '(no name)'),
         COALESCE(u.phone, ''),
         (SELECT count(*) FROM memberships m WHERE m.user_id = u.id)
  FROM users u
  ORDER BY u.id
""")

IO.puts("All users:")
Enum.each(rows, fn [id, email, name, phone, mcount] ->
  IO.puts("  id=" <> to_string(id) <> "  " <> String.pad_trailing(email, 35) <> "  name=" <> String.pad_trailing(name, 22) <> "  phone=" <> String.pad_trailing(phone, 14) <> "  memberships=" <> to_string(mcount))
end)

{:ok, %{rows: mrows}} = Repo.query("""
  SELECT m.id, m.user_id, m.company_id, m.role, m.active
  FROM memberships m
  ORDER BY m.id
""")
IO.puts("\nAll memberships:")
Enum.each(mrows, fn [id, uid, cid, role, active] ->
  IO.puts("  membership_id=" <> to_string(id) <> " user_id=" <> to_string(uid) <> " company_id=" <> to_string(cid) <> " role=" <> role <> " active=" <> to_string(active))
end)
