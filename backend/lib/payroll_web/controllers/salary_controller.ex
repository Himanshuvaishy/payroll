defmodule PayrollWeb.SalaryController do
  use PayrollWeb, :controller

  alias Payroll.HR.Employee
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.Payroll, as: PayrollCtx

  def show(%{assigns: %{scope: scope}} = conn, %{"employee_id" => employee_id}) do
    case Integer.parse(employee_id) do
      {id, _} ->
        case PayrollCtx.get_active_salary_structure(id) do
          nil ->
            json(conn, %{data: nil})

          structure ->
            # Make sure caller is allowed to see this employee
            employee = Repo.get(Employee, id)

            cond do
              is_nil(employee) ->
                conn |> put_status(:not_found) |> json(%{error: "not_found"})

              employee.company_id != Scope.company_id(scope) ->
                conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

              not (Scope.admin?(scope) or
                     (employee.user_id && employee.user_id == Scope.user_id(scope))) ->
                conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

              true ->
                json(conn, %{data: render_structure(structure)})
            end
        end

      :error ->
        conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
    end
  end

  def upsert(%{assigns: %{scope: scope}} = conn, %{"employee_id" => employee_id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Integer.parse(employee_id) do
        {id, _} ->
          attrs =
            params
            |> Map.take(["effective_from", "ctc_annual", "currency", "components"])

          case PayrollCtx.upsert_salary_structure(scope, id, attrs) do
            {:ok, structure} ->
              json(conn, %{data: render_structure(structure)})

            {:error, :not_found} ->
              conn |> put_status(:not_found) |> json(%{error: "employee_not_found"})

            {:error, :forbidden} ->
              conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

            {:error, %Ecto.Changeset{} = cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
          end

        :error ->
          conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
      end
    end
  end

  def suggest(conn, %{"ctc" => ctc}) do
    json(conn, %{data: PayrollCtx.suggest_components(ctc)})
  end

  def suggest(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "ctc query param required"})

  defp render_structure(s) do
    components =
      if Ecto.assoc_loaded?(s.pay_components),
        do: Enum.map(s.pay_components, &render_component/1),
        else: []

    %{
      id: s.id,
      employee_id: s.employee_id,
      effective_from: s.effective_from,
      ctc_annual: s.ctc_annual,
      currency: s.currency,
      components: components
    }
  end

  defp render_component(c) do
    %{id: c.id, code: c.code, label: c.label, kind: c.kind, amount: c.amount, taxable: c.taxable}
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
