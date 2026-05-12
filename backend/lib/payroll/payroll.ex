defmodule Payroll.Payroll do
  @moduledoc """
  Salary structures, pay runs, and payslips.

  Run workflow:
    1. Create a draft `PayRun` for a period.
    2. For each active employee, snapshot their current `SalaryStructure`
       and generate a `Payslip` with `PayslipItem`s.
    3. Lock the run (`status: "locked"`), then later mark `paid`.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.Employee
  alias Payroll.Payroll.{PayRun, Payslip, PayslipItem, SalaryStructure, PayComponent}

  # ----- Salary structures -----

  def get_active_salary_structure(employee_id, as_of \\ Date.utc_today()) do
    from(s in SalaryStructure,
      where: s.employee_id == ^employee_id and s.effective_from <= ^as_of,
      order_by: [desc: s.effective_from],
      limit: 1,
      preload: :pay_components
    )
    |> Repo.one()
  end

  def create_salary_structure(attrs) do
    %SalaryStructure{}
    |> SalaryStructure.changeset(attrs)
    |> Repo.insert()
  end

  def add_pay_component(salary_structure_id, attrs) do
    attrs = Map.put(attrs, "salary_structure_id", salary_structure_id)

    %PayComponent{}
    |> PayComponent.changeset(attrs)
    |> Repo.insert()
  end

  @doc """
  Atomically replace (or create) the active salary structure for an employee.

  attrs: %{
    "effective_from"  => ISO date or %Date{},
    "ctc_annual"      => decimal,
    "components"      => [%{"code","label","kind","amount","taxable"}, ...]
  }
  """
  def upsert_salary_structure(%Scope{} = scope, employee_id, attrs) do
    employee = Repo.get(Employee, employee_id)

    cond do
      is_nil(employee) ->
        {:error, :not_found}

      employee.company_id != Scope.company_id(scope) ->
        {:error, :forbidden}

      true ->
        components = Map.get(attrs, "components", []) || []
        struct_attrs = Map.drop(attrs, ["components"]) |> Map.put("employee_id", employee_id)

        Repo.transaction(fn ->
          # Delete previous structures (and their components via cascade) for this employee
          # Simpler than versioning for MVP: one active structure per employee.
          existing =
            from(s in SalaryStructure, where: s.employee_id == ^employee_id) |> Repo.all()

          Enum.each(existing, fn s ->
            from(c in PayComponent, where: c.salary_structure_id == ^s.id) |> Repo.delete_all()
            Repo.delete!(s)
          end)

          {:ok, structure} =
            %SalaryStructure{}
            |> SalaryStructure.changeset(stringify(struct_attrs))
            |> Repo.insert()

          inserted =
            Enum.map(components, fn c ->
              attrs = c |> stringify() |> Map.put("salary_structure_id", structure.id)
              %PayComponent{} |> PayComponent.changeset(attrs) |> Repo.insert!()
            end)

          %{structure | pay_components: inserted}
        end)
    end
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end

  @doc """
  Indian-style default breakdown for a given annual CTC.
  Returns a list of suggested monthly pay components.
  """
  def suggest_components(ctc_annual) when is_integer(ctc_annual) do
    monthly = Decimal.div(Decimal.new(ctc_annual), Decimal.new(12)) |> round_money()
    basic = Decimal.mult(monthly, Decimal.from_float(0.50)) |> round_money()
    hra = Decimal.mult(basic, Decimal.from_float(0.40)) |> round_money()
    special = Decimal.sub(Decimal.sub(monthly, basic), hra) |> round_money()

    pf_raw = Decimal.mult(basic, Decimal.from_float(0.12)) |> round_money()
    pf = if Decimal.compare(pf_raw, Decimal.new(1800)) == :gt, do: Decimal.new(1800), else: pf_raw

    [
      %{code: "BASIC", label: "Basic", kind: "earning", amount: basic, taxable: true},
      %{code: "HRA", label: "House Rent Allowance", kind: "earning", amount: hra, taxable: true},
      %{code: "SPECIAL", label: "Special Allowance", kind: "earning", amount: special, taxable: true},
      %{code: "PF", label: "Provident Fund (Employee)", kind: "deduction", amount: pf, taxable: false},
      %{code: "PT", label: "Professional Tax", kind: "deduction", amount: Decimal.new(200), taxable: false}
    ]
  end

  def suggest_components(ctc_annual) when is_binary(ctc_annual) do
    case Integer.parse(ctc_annual) do
      {n, _} -> suggest_components(n)
      :error -> []
    end
  end

  defp round_money(d), do: Decimal.round(d, 0)

  # ----- Pay runs -----

  def list_pay_runs(%Scope{} = scope) do
    from(r in PayRun,
      where: r.company_id == ^Scope.company_id(scope),
      order_by: [desc: r.period_start]
    )
    |> Repo.all()
  end

  def get_pay_run!(%Scope{} = scope, id) do
    Repo.get_by!(PayRun, id: id, company_id: Scope.company_id(scope))
  end

  def create_pay_run(%Scope{} = scope, %{period_start: start_date, period_end: end_date}) do
    %PayRun{}
    |> PayRun.changeset(%{
      company_id: Scope.company_id(scope),
      period_start: start_date,
      period_end: end_date,
      status: "draft"
    })
    |> Repo.insert()
  end

  @doc """
  Generates payslips for every active employee in the company for this run.
  Idempotent: deletes existing payslips on the run first, then re-creates.
  Run must be in `draft` status.
  """
  def generate_payslips(%Scope{} = scope, %PayRun{status: "draft"} = run) do
    # Only employees who'd actually joined by the period end. Historical pay
    # runs shouldn't include people who weren't even hired yet.
    employees =
      from(e in Employee,
        where:
          e.company_id == ^Scope.company_id(scope) and e.status == "active" and
            (is_nil(e.date_of_joining) or e.date_of_joining <= ^run.period_end)
      )
      |> Repo.all()

    Repo.transaction(fn ->
      from(p in Payslip, where: p.pay_run_id == ^run.id) |> Repo.delete_all()

      Enum.each(employees, fn emp ->
        case get_active_salary_structure(emp.id, run.period_end) do
          nil -> :skip
          struct -> insert_payslip(run, emp, struct)
        end
      end)

      run
    end)
  end

  def generate_payslips(_, %PayRun{}), do: {:error, :run_not_draft}

  def lock_pay_run(%Scope{} = scope, %PayRun{} = run) do
    if run.company_id == Scope.company_id(scope) do
      run
      |> PayRun.changeset(%{status: "locked", locked_at: DateTime.utc_now() |> DateTime.truncate(:second)})
      |> Repo.update()
    else
      {:error, :forbidden}
    end
  end

  def list_payslips(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]
    pay_run_id = opts[:pay_run_id]

    query =
      from(p in Payslip,
        join: e in Employee,
        on: p.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: p.inserted_at],
        preload: [:employee, :payslip_items]
      )

    query = if employee_id, do: from(p in query, where: p.employee_id == ^employee_id), else: query
    query = if pay_run_id, do: from(p in query, where: p.pay_run_id == ^pay_run_id), else: query

    Repo.all(query)
  end

  @standard_days_per_month Decimal.new(30)

  defp insert_payslip(run, employee, %SalaryStructure{pay_components: components} = _struct) do
    base_items = Enum.map(components, &component_to_item/1)

    # ---- Loss-of-Pay calculation ----
    lop_days =
      Payroll.Attendance.lop_days_in_period(employee.id, run.period_start, run.period_end)

    leave_days =
      Payroll.Attendance.leave_days_in_period(employee.id, run.period_start, run.period_end)

    {gross_before_lop, _deductions_before_lop} = compute_totals(base_items)

    lop_amount =
      if Decimal.compare(lop_days, Decimal.new(0)) == :gt do
        per_day = Decimal.div(gross_before_lop, @standard_days_per_month)
        Decimal.mult(per_day, lop_days) |> Decimal.round(0)
      else
        Decimal.new(0)
      end

    items =
      if Decimal.compare(lop_amount, Decimal.new(0)) == :gt do
        base_items ++
          [
            %{
              "code" => "LOP",
              "label" => "Loss of Pay (#{Decimal.to_string(lop_days, :normal)} day(s))",
              "kind" => "deduction",
              "amount" => lop_amount
            }
          ]
      else
        base_items
      end

    {gross, deductions} = compute_totals(items)
    net = Decimal.sub(gross, deductions)

    snapshot_components =
      Enum.map(components, &Map.take(&1, [:code, :label, :kind, :amount])) ++
        if(Decimal.compare(lop_amount, Decimal.new(0)) == :gt,
          do: [%{code: "LOP", label: "Loss of Pay", kind: "deduction", amount: lop_amount}],
          else: []
        )

    {:ok, payslip} =
      %Payslip{}
      |> Payslip.changeset(%{
        pay_run_id: run.id,
        employee_id: employee.id,
        gross: gross,
        deductions: deductions,
        net: net,
        snapshot: %{
          period_start: run.period_start,
          period_end: run.period_end,
          standard_days: @standard_days_per_month,
          leave_days: leave_days,
          lop_days: lop_days,
          paid_days: Decimal.sub(@standard_days_per_month, lop_days),
          components: snapshot_components
        }
      })
      |> Repo.insert()

    Enum.each(items, fn attrs ->
      attrs = Map.put(attrs, "payslip_id", payslip.id)

      %PayslipItem{}
      |> PayslipItem.changeset(attrs)
      |> Repo.insert!()
    end)

    payslip
  end

  defp component_to_item(%PayComponent{} = c) do
    %{
      "code" => c.code,
      "label" => c.label,
      "kind" => c.kind,
      "amount" => c.amount
    }
  end

  defp compute_totals(items) do
    Enum.reduce(items, {Decimal.new(0), Decimal.new(0)}, fn item, {gross, ded} ->
      amount = item["amount"] || Decimal.new(0)

      case item["kind"] do
        "earning" -> {Decimal.add(gross, amount), ded}
        "deduction" -> {gross, Decimal.add(ded, amount)}
        _ -> {gross, ded}
      end
    end)
  end
end
