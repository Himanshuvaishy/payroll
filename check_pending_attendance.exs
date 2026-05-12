{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo

# Show every attendance row that's contributing to the "1" badge.
{:ok, %{rows: rows}} =
  Repo.query("""
    SELECT a.id, a.work_date, a.review_status, COALESCE(a.late_reason,'') AS reason,
           e.employee_code, COALESCE(u.name,'') AS name
    FROM attendance_logs a
    JOIN employees e ON e.id = a.employee_id
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = 1
      AND (a.review_status = 'pending'
           OR (a.late_reason IS NOT NULL AND a.late_reason <> '' AND a.review_status = 'approved'))
    ORDER BY a.work_date DESC
  """)

IO.puts("Rows contributing to 'late_reviews' badge count:")
Enum.each(rows, fn [id, date, status, reason, code, name] ->
  IO.puts("  log_id=" <> to_string(id) <>
    "  date=" <> to_string(date) <>
    "  status=" <> status <>
    "  emp=" <> code <> "/" <> name <>
    "  reason=" <> reason)
end)

# Also show pending leaves and reimbursements
{:ok, %{rows: lrows}} =
  Repo.query("""
    SELECT r.id, r.start_date, r.end_date, r.status, COALESCE(r.reason,''), e.employee_code, COALESCE(u.name,'')
    FROM leave_requests r
    JOIN employees e ON e.id = r.employee_id
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = 1 AND r.status = 'pending'
    ORDER BY r.inserted_at DESC
  """)

IO.puts("\nPending leave_requests:")
Enum.each(lrows, fn [id, sd, ed, status, reason, code, name] ->
  IO.puts("  id=" <> to_string(id) <>
    "  " <> to_string(sd) <> " -> " <> to_string(ed) <>
    "  " <> status <> "  emp=" <> code <> "/" <> name <> "  reason=" <> reason)
end)

{:ok, %{rows: crows}} =
  Repo.query("""
    SELECT c.id, c.category, c.amount, c.status, e.employee_code, COALESCE(u.name,'')
    FROM claims c
    JOIN employees e ON e.id = c.employee_id
    LEFT JOIN users u ON u.id = e.user_id
    WHERE e.company_id = 1 AND c.status = 'pending'
    ORDER BY c.inserted_at DESC
  """)

IO.puts("\nPending reimbursements:")
Enum.each(crows, fn [id, cat, amt, status, code, name] ->
  IO.puts("  id=" <> to_string(id) <>
    "  " <> cat <> " " <> to_string(amt) <>
    "  " <> status <> "  emp=" <> code <> "/" <> name)
end)
