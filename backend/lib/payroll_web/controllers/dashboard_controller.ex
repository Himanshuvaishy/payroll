defmodule PayrollWeb.DashboardController do
  use PayrollWeb, :controller

  alias Payroll.{Dashboard, HR, Repo, Scope}
  import Ecto.Query

  def show(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    cond do
      # Owners always see the owner dashboard — clean admin queue,
      # no personal attendance/payroll mixed in. This used to branch
      # on "does the user have an Employee row?" which made an owner
      # who *also* has an employee identity (e.g. Divya, who runs
      # payroll AND clocks in like staff) fall into the employee
      # view. Branching on role keeps the two surfaces separate:
      # the owner identity (phone login → user 19) always lands here;
      # her employee identity (email login → user 25) hits the
      # for_employee branch below.
      Scope.owner?(scope) ->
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

      true ->
        case HR.ensure_employee_for_user(scope, user) do
          {:ok, nil} ->
            # Non-owner with no employee row (rare — admins/managers
            # provisioned without an Employee). Show the admin queue.
            snapshot = %{
              owner: false,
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
  end

  @doc """
  Tiny endpoint that returns just the approvals_summary block, for the
  sidebar to poll cheaply (no payslip / attendance aggregation cost).
  """
  def approvals_summary(%{assigns: %{scope: scope}} = conn, _params) do
    json(conn, %{data: Dashboard.admin_pending_approvals_summary(scope)})
  end

  @doc """
  Full pending-approvals list for the dedicated /admin/approvals page.
  Returns a flat list of {kind, id, employee, ...} items covering
  leaves + late check-ins + reimbursements. Frontend groups by kind.
  """
  def approvals(%{assigns: %{scope: scope}} = conn, _params) do
    # viewer? — owner/admin/hr can see the consolidated approvals
    # queue. HR is read-only (the approve/reject controllers below
    # still gate on admin?), but they can see what's pending so
    # they can chase managers if needed.
    if not Payroll.Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      json(conn, %{data: Dashboard.admin_pending_approvals(scope)})
    end
  end

  @doc """
  Stamp a sidebar surface as "seen" for the current user. Returns the
  fresh approvals summary so the caller can update its local state
  without waiting for the next poll. Surface must be one of
  reimbursements / attendance / leaves.
  """
  def mark_approvals_seen(%{assigns: %{scope: scope, current_user: user}} = conn, %{
        "surface" => surface
      })
      when surface in ["reimbursements", "attendance", "leaves"] do
    case Payroll.Accounts.mark_notifications_seen(user, surface) do
      {:ok, updated_user} ->
        # Use the updated user for the fresh summary so the response
        # reflects the just-dismissed state.
        new_scope = %{scope | user: updated_user}
        conn
        |> assign(:current_user, updated_user)
        |> json(%{data: Dashboard.admin_pending_approvals_summary(new_scope)})

      {:error, _} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_update"})
    end
  end

  def mark_approvals_seen(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "invalid_surface"})

  defp count_active_employees(scope) do
    company_id = Scope.company_id(scope)

    # Excludes kiosk-mode users (added 2026-06-03) — the shared
    # restaurant phones auto-create Employee rows during OTP signup
    # but represent devices, not people. Without this filter the
    # dashboard's "Active employees" count was off by however many
    # kiosk phones the company had registered (3 at The Salad House).
    from(e in Payroll.HR.Employee,
      left_join: u in Payroll.Accounts.User,
      on: u.id == e.user_id,
      where:
        e.company_id == ^company_id and e.status == "active" and
          (is_nil(u.kiosk_mode) or u.kiosk_mode == false),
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
