{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Payroll.SalaryStructure
import Ecto.Query

{count, _} =
  Repo.update_all(
    from(s in SalaryStructure, where: s.effective_from > ^~D[2024-01-01]),
    set: [effective_from: ~D[2024-01-01]]
  )

IO.puts("Backdated #{count} salary structures to 2024-01-01")
IO.puts("Pay runs from any month in 2024-2026 will now find an active salary for everyone.")
