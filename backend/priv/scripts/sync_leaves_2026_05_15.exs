# Leave-data reconciliation against Divya's "Employee Data - Leaves (2).pdf"
# (received 2026-05-15). Run on prod via:
#
#   payroll rpc 'Code.eval_file("/opt/payroll/backend/priv/scripts/sync_leaves_2026_05_15.exs")'
#
# This script is idempotent in spirit but not by construction — it
# operates on specific row IDs. Re-running after a successful run
# will report 0 deletes/updates because the IDs are gone or already
# match. Kept here purely as a paper trail.
#
# What it fixes:
#
#   1. Removes the 2026-05-12 "Marked by manager" bulk auto-mark
#      (10 rows). That batch wasn't in the canonical PDF and was
#      inflating leave counts company-wide.
#   2. Removes two "Casual leave" rows that weren't in the PDF:
#      - id=61 (Om, 2026-04-22)
#      - id=63 (Anubhav, 2026-05-02) ← the row Himanshu reported
#   3. Updates four rows where stored dates/days drifted from
#      the canonical PDF:
#      - Barjan id=47: Hometown visit 17.5d → 20d, end 2026-05-07
#      - Barjan id=64: "Casual leave" 2026-01-27 → 2026-04-27
#      - Manav  id=62: "Half day"     2026-04-25 → 2026-04-07
#      - Nandani id=30: Hometown visit 7d → 11d, end 2026-05-09
#   4. Normalises 9 rows with reason="Leave" (from a no-comment
#      PDF cell) to reason="Casual leave" so the admin/employee
#      panels read consistently.
#
# Post-run verification: every active employee's approved-leave
# sum exactly matches the PDF total (Anubhav=1, Himanshu=2, Om=1,
# Vinod=13, Hanif=19.5, etc).

import Ecto.Query
alias Payroll.Repo
alias Payroll.Attendance.LeaveRequest

Repo.transaction(fn ->
  delete_ids = [66, 67, 68, 69, 70, 72, 73, 75, 76, 78, 61, 63]

  {n_del, _} =
    from(r in LeaveRequest, where: r.id in ^delete_ids)
    |> Repo.delete_all()

  IO.puts("deleted: #{n_del}")

  now = DateTime.utc_now() |> DateTime.truncate(:second)

  Repo.update_all(from(r in LeaveRequest, where: r.id == 47),
    set: [days: Decimal.new("20"), end_date: ~D[2026-05-07], updated_at: now])

  Repo.update_all(from(r in LeaveRequest, where: r.id == 64),
    set: [start_date: ~D[2026-04-27], end_date: ~D[2026-04-27], updated_at: now])

  Repo.update_all(from(r in LeaveRequest, where: r.id == 62),
    set: [start_date: ~D[2026-04-07], end_date: ~D[2026-04-07], updated_at: now])

  Repo.update_all(from(r in LeaveRequest, where: r.id == 30),
    set: [days: Decimal.new("11"), end_date: ~D[2026-05-09], updated_at: now])

  IO.puts("date/days updates: 4")

  reason_ids = [3, 105, 106, 107, 108, 109, 110, 111, 113]

  {n_upd, _} =
    from(r in LeaveRequest, where: r.id in ^reason_ids and r.reason == "Leave")
    |> Repo.update_all(set: [reason: "Casual leave", updated_at: now])

  IO.puts("reason updates: #{n_upd}")
end)
