# Purge the dummy ₹25,000/month salary structures + everything
# derived from them.
#
# Context: a bulk insert on 2026-05-12 set every employee's CTC
# to ₹3,00,000 (= ₹25k/month gross) as test data. An April 2026
# pay run was then executed against those structures, producing
# 15 payslips of ₹25k each. Himanshu flagged all of this as dummy
# and asked for a clean slate.
#
# Run on prod via:
#
#   payroll rpc 'Code.eval_file("/opt/payroll/backend/priv/scripts/purge_dummy_salaries_2026_05_15.exs")'
#
# Effect:
#   - 45 payslip_items deleted
#   - 15 payslips deleted (all gross=₹25k, all from the one pay run)
#   - 1 pay_run deleted (April 2026)
#   - 42 pay_components deleted (3 per dummy structure × 14)
#   - 14 salary_structures deleted (every ctc_annual = 300000 row)
#
# What stays:
#   - 3 salary_structures with non-25k amounts (manually set after
#     the bulk insert): Himanshu ₹500k, Harshit ₹350k, Anubhav ₹3M.
#     Treat these as test values that an admin entered deliberately;
#     drop them through the UI if they're no longer wanted.

import Ecto.Query
alias Payroll.Repo
alias Payroll.Payroll.{SalaryStructure, PayComponent, Payslip, PayslipItem, PayRun}

Repo.transaction(fn ->
  {n_items, _} = Repo.delete_all(PayslipItem)
  IO.puts("payslip_items deleted: #{n_items}")

  {n_payslips, _} = Repo.delete_all(Payslip)
  IO.puts("payslips deleted: #{n_payslips}")

  {n_runs, _} = Repo.delete_all(PayRun)
  IO.puts("pay_runs deleted: #{n_runs}")

  dummy_ids =
    from(s in SalaryStructure,
      where: s.ctc_annual == ^Decimal.new(300000),
      select: s.id
    )
    |> Repo.all()

  {n_pc, _} =
    from(c in PayComponent, where: c.salary_structure_id in ^dummy_ids)
    |> Repo.delete_all()

  IO.puts("pay_components deleted: #{n_pc}")

  {n_struct, _} =
    from(s in SalaryStructure, where: s.id in ^dummy_ids)
    |> Repo.delete_all()

  IO.puts("salary_structures deleted: #{n_struct}")
end)
