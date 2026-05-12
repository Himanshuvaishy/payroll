{:ok, _} = Application.ensure_all_started(:payroll)
alias Payroll.Repo
alias Payroll.Accounts.Company
alias Payroll.HR.Employee

company = Repo.get_by!(Company, slug: "the-salad-house")

case Repo.get_by(Employee, employee_code: "TSH-006", company_id: company.id) do
  nil ->
    IO.puts("ERROR: no TSH-006")

  emp ->
    if emp.shift == "tech" do
      IO.puts("Arbaz already on tech")
    else
      {:ok, _} =
        emp
        |> Ecto.Changeset.change(shift: "tech")
        |> Repo.update()

      IO.puts("Arbaz (TSH-006) moved: #{emp.shift} -> tech")
    end
end
