defmodule PayrollWeb.TaxController do
  use PayrollWeb, :controller

  alias Payroll.{HR, Scope, Tax}
  alias Payroll.Payroll, as: PayrollCtx
  alias Payroll.Tax.Calculator

  def my_declaration(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    fy = params["financial_year"] || current_fy()

    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "no_employee_record"})

      emp ->
        {:ok, decl} = Tax.get_or_create_declaration(scope, emp.id, fy, params["regime"] || "new")
        json(conn, %{data: render_decl(decl)})
    end
  end

  def add_item(%{assigns: %{scope: _scope}} = conn, %{"declaration_id" => id} = params) do
    case Tax.add_item(id, params) do
      {:ok, item} -> conn |> put_status(:created) |> json(%{data: Map.take(item, [:id, :section, :label, :amount, :proof_path])})
      {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  @doc """
  Annual tax projection for the signed-in employee. Returns both old and new
  regime outcomes so the employee can see which is cheaper.

  ?employee_id=N (admin only) lets admin look at someone else's projection.
  """
  def projection(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    target_emp =
      cond do
        Scope.admin?(scope) and params["employee_id"] ->
          case Integer.parse(to_string(params["employee_id"])) do
            {id, _} -> HR.get_employee!(scope, id)
            :error -> nil
          end

        true ->
          HR.get_employee_for_user(scope, user.id)
      end

    cond do
      is_nil(target_emp) ->
        conn |> put_status(:not_found) |> json(%{error: "no_employee_record"})

      true ->
        annual_gross = compute_annual_gross(target_emp.id)
        decls_for_emp = declarations_payload(scope, target_emp.id)

        result = Calculator.compute(annual_gross, decls_for_emp)

        json(conn, %{
          data: %{
            employee: %{id: target_emp.id, employee_code: target_emp.employee_code},
            annual_gross: result.annual_gross,
            recommendation: result.recommendation,
            new_regime: result.new,
            old_regime: result.old,
            declarations: decls_for_emp
          }
        })
    end
  end

  @doc """
  Admin-only: return tax projection summary for every active employee in
  the company. Used by the admin's Tax Deductions page.
  """
  def projection_all(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      employees = HR.list_employees(scope)

      data =
        Enum.map(employees, fn emp ->
          annual_gross = compute_annual_gross(emp.id)
          decls = declarations_payload(scope, emp.id)
          result = Calculator.compute(annual_gross, decls)

          %{
            employee: %{
              id: emp.id,
              employee_code: emp.employee_code,
              name: (emp.user && emp.user.name) || nil,
              email: (emp.user && emp.user.email) || nil
            },
            annual_gross: annual_gross,
            has_salary: annual_gross > 0,
            recommendation: result.recommendation,
            new_regime: %{
              total_tax: result.new.total_tax,
              monthly_tds: result.new.monthly_tds,
              net_in_hand_monthly: result.new.net_in_hand_monthly
            },
            old_regime: %{
              total_tax: result.old.total_tax,
              monthly_tds: result.old.monthly_tds,
              net_in_hand_monthly: result.old.net_in_hand_monthly
            }
          }
        end)

      json(conn, %{data: data})
    end
  end

  defp compute_annual_gross(employee_id) do
    case PayrollCtx.get_active_salary_structure(employee_id) do
      nil ->
        0

      %{pay_components: components} ->
        monthly_earnings =
          components
          |> Enum.filter(fn c -> c.kind == "earning" end)
          |> Enum.reduce(Decimal.new(0), fn c, acc -> Decimal.add(acc, c.amount || Decimal.new(0)) end)

        Decimal.mult(monthly_earnings, Decimal.new(12)) |> Decimal.to_integer()
    end
  end

  defp declarations_payload(scope, employee_id) do
    Tax.list_declarations(scope, employee_id: employee_id)
    |> Enum.flat_map(fn d ->
      if Ecto.assoc_loaded?(d.declaration_items) do
        Enum.map(d.declaration_items, fn it ->
          %{section: it.section, label: it.label, amount: it.amount}
        end)
      else
        []
      end
    end)
  end

  defp current_fy do
    today = Date.utc_today()
    if today.month >= 4, do: "#{today.year}-#{String.slice(Integer.to_string(today.year + 1), 2..3)}", else: "#{today.year - 1}-#{String.slice(Integer.to_string(today.year), 2..3)}"
  end

  defp render_decl(d) do
    %{
      id: d.id,
      financial_year: d.financial_year,
      regime: d.regime,
      status: d.status,
      total_claimed: d.total_claimed,
      items:
        if(Ecto.assoc_loaded?(d.declaration_items),
          do: Enum.map(d.declaration_items, &Map.take(&1, [:id, :section, :label, :amount, :proof_path]))
        )
    }
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
