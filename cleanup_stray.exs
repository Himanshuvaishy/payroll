{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo

# Delete everything for company_id != 1 (The Salad House) and stray users
# in those other companies. Shashank (user_id=1) is owner of company 1.

Repo.query!("DELETE FROM memberships WHERE company_id != 1")
Repo.query!("DELETE FROM employees WHERE company_id != 1")
Repo.query!("DELETE FROM leave_types WHERE company_id != 1")
Repo.query!("DELETE FROM departments WHERE company_id != 1")
Repo.query!("DELETE FROM designations WHERE company_id != 1")
Repo.query!("DELETE FROM holidays WHERE company_id != 1")
Repo.query!("DELETE FROM companies WHERE id != 1")

# Now delete users with no remaining memberships (those signed up for other companies only)
Repo.query!("""
  DELETE FROM users
  WHERE id != 1
    AND id NOT IN (SELECT DISTINCT user_id FROM memberships WHERE user_id IS NOT NULL)
""")

{:ok, %{rows: [[u]]}} = Repo.query("SELECT count(*) FROM users")
{:ok, %{rows: [[c]]}} = Repo.query("SELECT count(*) FROM companies")
{:ok, %{rows: [[e]]}} = Repo.query("SELECT count(*) FROM employees")
{:ok, %{rows: [[m]]}} = Repo.query("SELECT count(*) FROM memberships")
{:ok, %{rows: [[l]]}} = Repo.query("SELECT count(*) FROM leave_requests")
IO.puts("AFTER cleanup: users=" <> to_string(u) <> " companies=" <> to_string(c) <> " employees=" <> to_string(e) <> " memberships=" <> to_string(m) <> " leaves=" <> to_string(l))
