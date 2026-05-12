defmodule PayrollWeb.DashboardController do
  use PayrollWeb, :controller

  alias Payroll.{Dashboard, HR, Repo, Scope}
  import Ecto.Query

  def show(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    case HR.ensure_employee_for_user(scope, user) do
      {:ok, nil} ->
        # Owner view — no personal payroll data, just admin queue
        snapshot = %{
          owner: true,
          employee_count: count_active_employees(scope),
          admin_count: count_admins(scope),
          today: %{date: Date.utc_today(), active_check_in: nil, is_late_today: false},
          attendance: %{
            days_logged_this_month: 0,
            days_logged_this_week: 0,
            late_marks_this_month: 0,
            late_marks_this_week: 0,
            late_dates: [],
            recent: []
          },
          leave: %{usage_this_month: [], my_pending_requests: 0},
          pay: %{latest_payslip: nil, has_salary_structure: false},
          settings: %{work_start_time: "09:30", late_after_time: "10:00"},
          pending_approvals: Dashboard.admin_pending_approvals(scope),
          approvals_summary: Dashboard.admin_pending_approvals_summary(scope)
        }

        json(conn, %{data: snapshot})

      {:ok, emp} ->
        snapshot = Dashboard.for_employee(scope, emp)

        snapshot =
          if Scope.admin?(scope) do
            snapshot
            |> Map.put(:pending_approvals, Dashboard.admin_pending_approvals(scope))
            |> Map.put(
              :approvals_summary,
              Dashboard.admin_pending_approvals_summary(scope)
            )
            |> Map.put(:employee_count, count_active_employees(scope))
            |> Map.put(:admin_count, count_admins(scope))
          else
            snapshot
          end

        json(conn, %{data: snapshot})

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  @doc """
  Tiny endpoint that returns just the approvals_summary block, for the
  sidebar to poll cheaply (no payslip / attendance aggregation cost).
  """
  def approvals_summary(%{assigns: %{scope: scope}} = conn, _params) do
    json(conn, %{data: Dashboard.admin_pending_approvals_summary(scope)})
  end

  defp count_active_employees(scope) do
    company_id = Scope.company_id(scope)

    from(e in Payroll.HR.Employee,
      where: e.company_id == ^company_id and e.status == "active",
      select: count(e.id)
    )
    |> Repo.one()
  end

  defp count_admins(scope) do
    company_id = Scope.company_id(scope)

    from(m in Payroll.Accounts.Membership,
      where:
        m.company_id == ^company_id and m.active == true and
          m.role in ["owner", "admin"],
      select: count(m.id)
    )
    |> Repo.one()
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
