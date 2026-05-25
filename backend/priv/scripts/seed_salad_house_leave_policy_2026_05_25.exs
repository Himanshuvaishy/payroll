# Seeds The Salad House leave types to match the May 2026 HR policy
# (Version 1.0). Idempotent — re-runnable; uses code + company_id as
# the natural key.
#
# Policy summary (see D:/.../salad_house_leave_policy.pdf):
#   • CL: 6/yr, monthly lapse, 2h notice, max 3 consecutive, 1 day on probation
#   • SL: 7/yr, monthly lapse, before-shift notice, med cert ≥ 2 days, 1 day on probation
#   • EL: 12/yr, year-end lapse, 7-day notice, min 3 consecutive, accrual 1/20 worked, 0 on probation
#   • Other + Emergency Leave: kept active alongside CL/SL/EL.
#     Initial run on 2026-05-25 archived them; the user reversed
#     that direction (they want OTH/EML available as catch-all
#     buckets for cases the formal policy doesn't cover, e.g. a
#     same-day "I'm not feeling well, didn't pre-plan" gap).
#
# Run from droplet:
#   /opt/payroll/backend/_build/prod/rel/payroll/bin/payroll rpc \
#     'Code.eval_file("/opt/payroll/backend/priv/scripts/seed_salad_house_leave_policy_2026_05_25.exs")'

import Ecto.Query

alias Payroll.Repo
alias Payroll.Attendance.LeaveType

company_id =
  Repo.one!(
    from c in Payroll.Accounts.Company,
      where: c.slug == "the-salad-house",
      select: c.id
  )

IO.puts("→ Seeding leave policy for The Salad House (company_id=#{company_id})")
IO.puts("")

# ----------- helper -----------

upsert = fn code, attrs ->
  existing = Repo.get_by(LeaveType, code: code, company_id: company_id)

  full_attrs =
    attrs
    |> Map.put(:company_id, company_id)
    |> Map.put(:code, code)
    |> Map.put_new(:active, true)

  case existing do
    nil ->
      cs = LeaveType.changeset(%LeaveType{}, full_attrs)

      case Repo.insert(cs) do
        {:ok, row} ->
          IO.puts("  [+] #{row.name} (#{code}) — quota=#{row.annual_quota}")

        {:error, cs} ->
          IO.puts("  [!] insert #{code} failed: #{inspect(cs.errors)}")
      end

    row ->
      cs = LeaveType.changeset(row, full_attrs)

      case Repo.update(cs) do
        {:ok, _row} ->
          IO.puts("  [~] #{full_attrs[:name] || row.name} (#{code}) — updated")

        {:error, cs} ->
          IO.puts("  [!] update #{code} failed: #{inspect(cs.errors)}")
      end
  end
end

# ----------- CL: Casual Leave -----------

upsert.("CL", %{
  name: "Casual Leave",
  annual_quota: Decimal.new("6"),
  monthly_quota: Decimal.new("0.5"),
  carry_forward_kind: "monthly",
  max_consecutive_days: 3,
  min_notice_hours: 2,
  probation_allowed_days: Decimal.new("1"),
  description:
    "For urgent personal or family matters. Maximum 3 consecutive days. Apply at least 2 hours before your shift. Unused CL lapses monthly — no carry-forward or encashment. During probation: 1 day allowed."
})

# ----------- SL: Sick Leave -----------

upsert.("SL", %{
  name: "Sick Leave",
  annual_quota: Decimal.new("7"),
  monthly_quota: Decimal.new("0.58"),
  carry_forward_kind: "monthly",
  requires_medical_cert_after_days: 2,
  probation_allowed_days: Decimal.new("1"),
  description:
    "When you're unwell. Inform your manager before your shift starts. A medical certificate is required for 2 or more consecutive days. Unused SL lapses monthly. During probation: 1 day allowed (medical cert required for more than 1 consecutive day)."
})

# ----------- EL: Earned / Privilege Leave -----------

upsert.("EL", %{
  name: "Earned Leave",
  annual_quota: Decimal.new("12"),
  carry_forward_kind: "year_end",
  min_consecutive_days: 3,
  min_notice_days: 7,
  accrual_per_n_working_days: 20,
  probation_allowed_days: Decimal.new("0"),
  description:
    "Planned time off. Accrues at 1 day per 20 working days, post-confirmation only. Apply at least 7 days in advance. Minimum 3 consecutive days per leave. Only one employee per shift may be on EL at the same time. Unused EL carries forward until year-end, then lapses. Not encashable on exit."
})

# ----------- Keep OTH + EML active (per 2026-05-25 reversal) -----------
# The user reversed the original archive decision so the kitchen
# team can still tag occasional "Other" or short-notice "Emergency"
# requests outside the formal CL/SL/EL buckets. No-op block kept
# here as a placeholder so if the policy ever does evict them, we
# know where the archive step lives.

ensure_active_codes = ["OTH", "EML"]

Enum.each(ensure_active_codes, fn code ->
  case Repo.get_by(LeaveType, code: code, company_id: company_id) do
    nil ->
      IO.puts("  [.] #{code} — not present, skipping")

    %{active: true} ->
      IO.puts("  [=] #{code} — already active")

    row ->
      cs = LeaveType.changeset(row, %{active: true})

      case Repo.update(cs) do
        {:ok, row} ->
          IO.puts("  [✓] #{row.name} (#{code}) — re-activated (active=true)")

        {:error, cs} ->
          IO.puts("  [!] re-activate #{code} failed: #{inspect(cs.errors)}")
      end
  end
end)

IO.puts("")
IO.puts("→ Final state:")

Repo.all(
  from lt in LeaveType,
    where: lt.company_id == ^company_id,
    order_by: [desc: lt.active, asc: lt.code],
    select: %{
      code: lt.code,
      name: lt.name,
      quota: lt.annual_quota,
      carry: lt.carry_forward_kind,
      probation: lt.probation_allowed_days,
      active: lt.active
    }
)
|> Enum.each(fn row ->
  flag = if row.active, do: " ", else: "X"

  IO.puts(
    "  [#{flag}] #{String.pad_trailing(row.code, 4)} #{String.pad_trailing(row.name, 20)} " <>
      "quota=#{row.quota || "—"}  carry=#{row.carry}  probation=#{row.probation}"
  )
end)
