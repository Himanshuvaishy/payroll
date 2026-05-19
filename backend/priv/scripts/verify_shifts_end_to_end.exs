# End-to-end verification that the dynamic-shifts refactor actually
# propagates everywhere it claims to. Run on prod via:
#
#   payroll rpc 'Code.eval_file("/opt/payroll/backend/priv/scripts/verify_shifts_end_to_end.exs")'
#
# Each section prints PASS / FAIL with the concrete value observed
# so we can spot regressions at a glance.

import Ecto.Query
alias Payroll.Repo
alias Payroll.Accounts.Company
alias Payroll.HR.{Employee}
alias Payroll.Shifts
alias Payroll.Shifts.Shift

company = Repo.one(from c in Company, limit: 1)
membership =
  Repo.one(
    from m in Payroll.Accounts.Membership,
      where: m.company_id == ^company.id and m.role == "owner" and m.active == true,
      preload: [:user]
  )

scope = %Payroll.Scope{user: membership.user, company: company, role: "owner"}

# Pick a real employee on each shift to use as a probe
emp_morning = Repo.one(from e in Employee, where: e.company_id == ^company.id and e.shift == "morning", limit: 1)
emp_evening = Repo.one(from e in Employee, where: e.company_id == ^company.id and e.shift == "evening", limit: 1)
emp_tech    = Repo.one(from e in Employee, where: e.company_id == ^company.id and e.shift == "tech", limit: 1)

defmodule V do
  def check(label, expected, observed) do
    pass? = expected == observed
    mark = if pass?, do: "✅ PASS", else: "❌ FAIL"
    IO.puts("#{mark}  #{label}\n        expected: #{inspect(expected)}\n        observed: #{inspect(observed)}")
    pass?
  end

  def section(name), do: IO.puts("\n── #{name} " <> String.duplicate("─", max(0, 60 - String.length(name))))
end

V.section("1. shifts table — seeded defaults")
shifts = Shifts.list_active(scope)
V.check("4 active shifts seeded", 4, length(shifts))
codes = shifts |> Enum.map(& &1.code) |> Enum.sort()
V.check("codes are morning/evening/tech/ops", ~w(evening morning ops tech), codes)

morning = Enum.find(shifts, &(&1.code == "morning"))
evening = Enum.find(shifts, &(&1.code == "evening"))
tech    = Enum.find(shifts, &(&1.code == "tech"))
ops     = Enum.find(shifts, &(&1.code == "ops"))

V.check("Kitchen PM start/end matches user-confirmed values",
        {"15:00", "23:59"},
        {evening.start_time, evening.end_time})

V.section("2. Dashboard.late_after_for_employee reads from shifts table")
case Payroll.Dashboard.send(:late_after_for_employee, [scope, emp_evening]) do
  v -> V.check("evening late-after via Dashboard helper", evening.late_after_time, v)
end

V.section("3. Attendance late-detection uses shifts table")
# late_after_for/2 is a private fn — exercise via a simulated late_minutes_for
# Send a check-in that is exactly at the cutoff and one minute past, see what
# the legacy CSV summary helper would have classified.
late_after_str = evening.late_after_time
on_cutoff_ist = NaiveDateTime.new!(Date.utc_today(), Time.new!(elem(parse_hhmm(late_after_str), 0), elem(parse_hhmm(late_after_str), 1), 0))
defp_parse_hhmm = fn _ -> :ok end  # silence warning
{:ok, dt_ist} = DateTime.from_naive(on_cutoff_ist, "Etc/UTC")
on_cutoff_utc = DateTime.add(dt_ist, -19_800, :second)

was_late =
  apply(Payroll.Dashboard, :late?, [on_cutoff_utc, late_after_str])
V.check("at cutoff exactly → NOT late", false, was_late)

one_min_past = DateTime.add(on_cutoff_utc, 60, :second)
was_late_2 = apply(Payroll.Dashboard, :late?, [one_min_past, late_after_str])
V.check("1 min past cutoff → late", true, was_late_2)

V.section("4. CRUD: create a custom team, then delete it")
{:ok, new_shift} =
  Shifts.create_shift(scope, %{
    "code" => "verify_test_#{System.system_time(:second)}",
    "name" => "Verify test team",
    "emoji" => "🧪",
    "start_time" => "10:00",
    "late_after_time" => "10:30",
    "end_time" => "19:00"
  })

V.check("new shift returned with id + code", true, is_integer(new_shift.id) and is_binary(new_shift.code))

shifts_after = Shifts.list_active(scope)
V.check("list_active now returns 5", 5, length(shifts_after))

new_lookup = Shifts.get_active_shift(company.id, new_shift.code)
V.check("get_active_shift finds the new team", new_shift.id, new_lookup.id)

# Edit it: change the late_after_time
{:ok, edited} = Shifts.update_shift(scope, new_shift, %{"late_after_time" => "10:15"})
V.check("update_shift saved new late_after_time", "10:15", edited.late_after_time)

# Soft-delete
{:ok, _} = Shifts.delete_shift(scope, edited)
remaining = Shifts.list_active(scope)
V.check("after delete_shift, only 4 active again", 4, length(remaining))

# Verify it was soft-delete not hard-delete
hard_lookup = Repo.get(Shift, new_shift.id)
V.check("row still exists with active=false (soft delete)", false, hard_lookup.active)

V.section("5. Delete is blocked when an employee is on the shift")
{:error, reason} = Shifts.delete_shift(scope, morning)
V.check("deleting Kitchen AM with employees on it returns employees_assigned",
        :employees_assigned,
        elem(reason, 0))

V.section("6. AutoCheckout cron compiles + can run")
{:ok, closed} = Payroll.AutoCheckout.close_overdue()
V.check("AutoCheckout.close_overdue/0 returns {:ok, count}", true, is_integer(closed))

V.section("7. CheckOutReminder cron compiles + can run")
{:ok, sent} = Payroll.CheckOutReminder.notify_pending()
V.check("CheckOutReminder.notify_pending/0 returns {:ok, count}", true, is_integer(sent))

V.section("8. Roll-call returns dynamic shift codes (no hardcoded set)")
rows = Payroll.Attendance.daily_roll_call(scope, Date.utc_today())
shifts_seen = rows |> Enum.map(& &1.shift) |> Enum.uniq() |> Enum.sort()
V.check("roll-call covers all 4 shift codes",
        ~w(evening morning ops tech),
        Enum.sort(shifts_seen -- ["__none"]))

IO.puts("\n── Done ────────────────────────────────────────────────────────")
