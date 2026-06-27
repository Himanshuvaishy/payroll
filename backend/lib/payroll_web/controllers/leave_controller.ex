defmodule PayrollWeb.LeaveController do
  use PayrollWeb, :controller

  import Ecto.Query

  alias Payroll.{Attendance, HR, Notifications, Repo, Scope}
  alias Payroll.Attendance.{LeaveRequest, LeaveType}

  # Fields returned by list_types + policy endpoints. Single source
  # so the apply-leave dropdown and the /admin/leave-policy / employee
  # /leave-policy pages don't drift.
  @leave_type_fields ~w(
    id name code annual_quota monthly_quota
    carry_forward_kind description
    max_consecutive_days min_consecutive_days
    min_notice_hours min_notice_days
    requires_medical_cert_after_days probation_allowed_days
    accrual_per_n_working_days active
  )a

  def list_types(%{assigns: %{scope: scope}} = conn, params) do
    # Admin pages pass ?include_archived=true to render the
    # archived "Other" / "Emergency Leave" types alongside the
    # active CL / SL / EL.
    include_archived = params["include_archived"] == "true"

    types =
      Attendance.list_leave_types(scope, include_archived: include_archived)

    json(conn, %{data: Enum.map(types, &Map.take(&1, @leave_type_fields))})
  end

  @doc """
  Read-only policy snapshot for the signed-in employee:
    • The full list of ACTIVE leave types with their rules.
    • The employee's probation status (on / past, with end date).
    • Per-type balance for the current calendar year — annual_quota
      minus the sum of approved leaves so far this year.

  Drives the in-app /leave-policy page (both web + future mobile)
  so the employee can see what they're entitled to + what they've
  used + how the rules apply to them specifically.

      GET /api/v1/leave/policy/me
  """
  def my_policy(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    types =
      Attendance.list_leave_types(scope)
      |> Enum.map(&Map.take(&1, @leave_type_fields))

    emp = HR.get_employee_for_user(scope, user.id)

    {probation, balances} =
      case emp do
        nil ->
          {nil, []}

        %{} = e ->
          {probation_status(e), compute_balances(e.id, types)}
      end

    json(conn, %{
      data: %{
        leave_types: types,
        probation: probation,
        balances: balances,
        year: Date.utc_today().year
      }
    })
  end

  # Returns %{on_probation: bool, end_date: Date|nil, days_remaining: int|nil}
  defp probation_status(%{probation_end_date: nil}), do: nil

  defp probation_status(%{probation_end_date: end_date}) do
    today = Date.utc_today()
    days_remaining = Date.diff(end_date, today)

    %{
      on_probation: days_remaining > 0,
      end_date: end_date,
      days_remaining: max(0, days_remaining)
    }
  end

  # Per-type: %{leave_type_id, used, remaining}. Used = sum of `days`
  # over approved + pending leave_requests intersecting THIS calendar
  # year for the employee. Phase 1 is naïve (annual only); Phase 2
  # adds the monthly-lapse logic for CL/SL.
  defp compute_balances(employee_id, types) do
    year = Date.utc_today().year
    year_start = Date.new!(year, 1, 1)
    year_end = Date.new!(year, 12, 31)

    used_by_type =
      from(lr in LeaveRequest,
        where:
          lr.employee_id == ^employee_id and
            lr.status in ["approved", "pending"] and
            lr.start_date <= ^year_end and lr.end_date >= ^year_start,
        group_by: lr.leave_type_id,
        select: {lr.leave_type_id, sum(lr.days)}
      )
      |> Repo.all()
      |> Map.new(fn {id, total} -> {id, total || Decimal.new(0)} end)

    adj_by_type = Attendance.leave_balance_adjustment_sum(employee_id)

    Enum.map(types, fn t ->
      used = Map.get(used_by_type, t.id, Decimal.new(0))
      quota = t.annual_quota || Decimal.new(0)
      adj = Map.get(adj_by_type, t.id, Decimal.new(0))
      remaining = Decimal.add(Decimal.sub(quota, used), adj)

      %{
        leave_type_id: t.id,
        code: t.code,
        name: t.name,
        annual_quota: quota,
        used: used,
        adjustment: adj,
        remaining: remaining
      }
    end)
  end

  @doc """
  Filtered leave-type list for the current user on `?date=YYYY-MM-DD`
  (defaults to today's IST operational date). Drives the apply-leave
  picker on web + mobile so EML only appears when the employee has
  checked in today.

  Returns the same shape as `list_types` but filtered. Always allowed
  to call. If no employee record (e.g. owner with no employee row)
  EML is excluded — owners don't check in so they shouldn't see it.
  """
  def leave_options(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    requested_date =
      case params["date"] do
        d when is_binary(d) ->
          case Date.from_iso8601(d) do
            {:ok, parsed} -> parsed
            _ -> ist_today()
          end

        _ ->
          ist_today()
      end

    types = Attendance.list_leave_types(scope)

    emp = HR.get_employee_for_user(scope, user.id)
    today = ist_today()
    is_today? = Date.compare(requested_date, today) == :eq

    checked_in_today? =
      cond do
        is_nil(emp) -> false
        not is_today? -> false
        true -> Attendance.checked_in_today?(emp.id, today)
      end

    filtered =
      Enum.filter(types, fn t ->
        case t.code do
          "EML" -> checked_in_today?
          _ -> true
        end
      end)

    json(conn, %{
      data:
        Enum.map(
          filtered,
          &Map.take(&1, [:id, :name, :code, :annual_quota, :monthly_quota])
        ),
      meta: %{
        date: Date.to_string(requested_date),
        checked_in_today: checked_in_today?,
        eml_available: Enum.any?(filtered, &(&1.code == "EML"))
      }
    })
  end

  defp ist_today do
    DateTime.utc_now()
    |> DateTime.add(5 * 3600 + 30 * 60, :second)
    |> DateTime.to_date()
  end

  def create_type(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.upsert_leave_type(scope, params) do
        {:ok, lt} ->
          conn
          |> put_status(:created)
          |> json(%{data: Map.take(lt, @leave_type_fields)})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update_type(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.update_leave_type(scope, id, params) do
        {:ok, lt} ->
          json(conn, %{data: Map.take(lt, @leave_type_fields)})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete_type(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.delete_leave_type(scope, id) do
        {:ok, _} -> send_resp(conn, :no_content, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end
  end

  def my_usage(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        json(conn, %{data: []})

      emp ->
        json(conn, %{data: Attendance.monthly_usage(emp.id)})
    end
  end

  @doc """
  Viewer (owner/admin/hr): leave usage for any employee in this
  company. Read-only — Scope.viewer? added 2026-05-26 so HR can see
  per-employee leave breakdown on /admin/employees/[id].
  GET /leave/usage/:employee_id
  """
  def usage_for(%{assigns: %{scope: scope}} = conn, %{"employee_id" => id}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      case Integer.parse(to_string(id)) do
        {emp_id, _} ->
          case HR.get_employee!(scope, emp_id) do
            %{} = _emp ->
              json(conn, %{data: Attendance.monthly_usage(emp_id)})
          end

        :error ->
          conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
      end
    end
  end

  @doc "POST /leave/balance-adjustments — admin grants (+) or deducts (-) leave-balance days for an employee."
  def adjust_balance(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      with {emp_id, _} <- Integer.parse(to_string(params["employee_id"])),
           %{} = _emp <- HR.get_employee!(scope, emp_id),
           {:ok, adj} <-
             Attendance.adjust_leave_balance(%{
               "employee_id" => emp_id,
               "leave_type_id" => params["leave_type_id"],
               "days" => params["days"],
               "reason" => params["reason"],
               "created_by_user_id" => user.id
             }) do
        conn
        |> put_status(:created)
        |> json(%{data: %{id: adj.id, leave_type_id: adj.leave_type_id, days: adj.days}})
      else
        :error ->
          conn |> put_status(:bad_request) |> json(%{error: "invalid_employee_id"})

        {:error, %Ecto.Changeset{} = cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})

        _ ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  @doc "GET /leave/balance-adjustments/:employee_id — list adjustments (viewer)."
  def list_balance_adjustments(%{assigns: %{scope: scope}} = conn, %{"employee_id" => id}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      case Integer.parse(to_string(id)) do
        {emp_id, _} ->
          adjs = Attendance.list_leave_balance_adjustments(emp_id)

          json(conn, %{
            data:
              Enum.map(adjs, fn a ->
                %{
                  id: a.id,
                  leave_type_id: a.leave_type_id,
                  days: a.days,
                  reason: a.reason,
                  inserted_at: a.inserted_at
                }
              end)
          })

        :error ->
          conn |> put_status(:bad_request) |> json(%{error: "invalid_id"})
      end
    end
  end

  def list_holidays(%{assigns: %{scope: scope}} = conn, _params) do
    json(conn, %{data: Enum.map(Attendance.list_holidays(scope), &Map.take(&1, [:id, :name, :date]))})
  end

  def index(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    # Admin can pass ?employee_id=N to drill into a specific employee.
    # Otherwise: admin sees ALL by default; pass ?mine=true to scope to themselves.
    # Non-admins always only see their own.
    opts =
      cond do
        Scope.viewer?(scope) and params["employee_id"] ->
          case Integer.parse(to_string(params["employee_id"])) do
            {id, _} -> [employee_id: id]
            :error -> [employee_id: -1]
          end

        params["mine"] == "true" or not Scope.viewer?(scope) ->
          case HR.get_employee_for_user(scope, user.id) do
            nil -> [employee_id: -1]
            emp -> [employee_id: emp.id]
          end

        true ->
          []
      end

    json(conn, %{data: Enum.map(Attendance.list_leave_requests(scope, opts), &render_req/1)})
  end

  def create(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    # Admin / HR can pass employee_id to create leave on behalf of someone.
    target_emp_id =
      if Scope.admin?(scope) and params["employee_id"] do
        params["employee_id"]
      else
        case HR.get_employee_for_user(scope, user.id) do
          nil -> nil
          emp -> emp.id
        end
      end

    cond do
      is_nil(target_emp_id) ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "no_employee_record"})

      true ->
        days = compute_days(scope, params["start_date"], params["end_date"])

        # Admin can specify status (e.g. pre-approve their own creation), others always pending.
        status =
          if Scope.admin?(scope) and params["status"] in ["approved", "pending"] do
            params["status"]
          else
            "pending"
          end

        approver_id =
          if status == "approved" do
            case HR.get_employee_for_user(scope, user.id) do
              %{id: id} -> id
              _ -> nil
            end
          else
            nil
          end

        attrs = %{
          "employee_id" => target_emp_id,
          "leave_type_id" => params["leave_type_id"],
          "start_date" => params["start_date"],
          "end_date" => params["end_date"],
          "days" => days,
          "reason" => params["reason"],
          "status" => status,
          "approver_id" => approver_id,
          # Admin can mark this request as fully unpaid (Loss of Pay).
          "lop_days" =>
            cond do
              Scope.admin?(scope) and params["mark_as_lop"] in [true, "true"] -> days
              Scope.admin?(scope) and params["lop_days"] -> params["lop_days"]
              true -> nil
            end
        }
        |> Enum.reject(fn {_k, v} -> is_nil(v) end)
        |> Map.new()

        case Attendance.create_leave_request(scope, attrs) do
          {:ok, r} ->
            # Notify admins ONLY if the request is pending (not pre-approved by an admin)
            if r.status == "pending" do
              spawn_notify_leave_applied(scope, r)
            end

            conn |> put_status(:created) |> json(%{data: render_req(r)})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
    end
  end

  defp spawn_notify_leave_applied(scope, request) do
    request = Payroll.Repo.preload(request, [employee: :user, leave_type: []])
    employee_name = (request.employee && request.employee.user && request.employee.user.name) || "An employee"
    leave_type_name = (request.leave_type && request.leave_type.name) || "leave"

    Task.start(fn ->
      Notifications.leave_applied(Scope.company_id(scope), %{
        leave_request_id: request.id,
        employee_id: request.employee_id,
        employee_name: employee_name,
        leave_type_name: leave_type_name,
        start_date: request.start_date,
        end_date: request.end_date,
        days: request.days,
        reason: request.reason
      })
    end)
  end

  def reject(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      approver = HR.get_employee_for_user(scope, user.id)
      approver_id = approver && approver.id

      case Attendance.update_leave_status(id, "rejected", approver_id) do
        {:ok, r} ->
          spawn_notify_leave_status(scope, r, "rejected")
          json(conn, %{data: render_req(r)})

        {:error, _} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Payroll.Repo.get(Payroll.Attendance.LeaveRequest, id) do
        nil -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        r ->
          # Make sure it belongs to this company via employee
          employee = Payroll.Repo.get(Payroll.HR.Employee, r.employee_id)

          if employee && employee.company_id == Scope.company_id(scope) do
            Payroll.Repo.delete!(r)
            send_resp(conn, :no_content, "")
          else
            conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
          end
      end
    end
  end

  @doc """
  Employee-driven leave withdrawal. Unlike delete/2 (admin-only hard
  delete), cancel marks the row "cancelled" so the history stays
  visible to admin. Allowed for status pending OR approved, as long as
  the leave hasn't started yet.
  """
  def cancel(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id}) do
    case Attendance.cancel_leave_request(scope, id, user.id) do
      {:ok, r} ->
        json(conn, %{data: render_req(r)})

      {:error, :not_found} ->
        conn |> put_status(:not_found) |> json(%{error: "not_found"})

      {:error, :forbidden} ->
        conn
        |> put_status(:forbidden)
        |> json(%{error: "forbidden", message: "You can only cancel your own leave."})

      {:error, :already_started} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "already_started",
          message:
            "Leave has already started — ask your admin to mark the day(s) differently if your plans changed."
        })

      {:error, {:invalid_status, status}} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "invalid_status",
          message: "Can't cancel a #{status} leave."
        })

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  # ----- Holidays admin CRUD -----

  def create_holiday(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.add_holiday(scope, params) do
        {:ok, h} ->
          conn |> put_status(:created) |> json(%{data: %{id: h.id, name: h.name, date: h.date}})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update_holiday(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.update_holiday(scope, id, Map.drop(params, ["id"])) do
        {:ok, h} ->
          json(conn, %{data: %{id: h.id, name: h.name, date: h.date}})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete_holiday(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Attendance.delete_holiday(scope, id) do
        {:ok, _} -> send_resp(conn, :no_content, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end
  end

  # Owner/admin edit of a leave's dates (and optionally reason) AFTER it
  # was created/approved. Recomputes `days` from the new range (Sundays +
  # holidays excluded) and updates in place so it reflects everywhere.
  # Owner/admin only (Scope.admin?).
  def update(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      attrs =
        %{
          "start_date" => params["start_date"],
          "end_date" => params["end_date"],
          "reason" => params["reason"],
          "days" => compute_days(scope, params["start_date"], params["end_date"])
        }
        |> Enum.reject(fn {_k, v} -> is_nil(v) end)
        |> Map.new()

      case Attendance.update_leave_request(scope, id, attrs) do
        {:ok, r} ->
          json(conn, %{data: render_req(r)})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, :forbidden} ->
          conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def approve(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id} = params) do
    # HR (Om) can approve leave like the owner — viewer? = owner/admin/hr.
    # Leave approval is people-management, not payroll/salary. Himanshu 2026-06-24.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      approver = HR.get_employee_for_user(scope, user.id)
      approver_id = approver && approver.id

      with {:ok, r} <- Attendance.update_leave_status(id, "approved", approver_id),
           {:ok, r} <- maybe_override_lop(r, params) do
        spawn_notify_leave_status(scope, r, "approved")
        json(conn, %{data: render_req(r)})
      else
        {:error, _} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  # When admin explicitly passes "lop_days" or "category" on approve, override
  # the auto-computed LOP. category: "paid" → lop=0, "lop" → lop=days, "auto" → leave as-is.
  defp maybe_override_lop(r, params) do
    cond do
      params["category"] == "paid" ->
        r
        |> Payroll.Attendance.LeaveRequest.changeset(%{"lop_days" => Decimal.new(0)})
        |> Payroll.Repo.update()

      params["category"] == "lop" ->
        r
        |> Payroll.Attendance.LeaveRequest.changeset(%{"lop_days" => r.days})
        |> Payroll.Repo.update()

      not is_nil(params["lop_days"]) ->
        r
        |> Payroll.Attendance.LeaveRequest.changeset(%{"lop_days" => params["lop_days"]})
        |> Payroll.Repo.update()

      true ->
        {:ok, r}
    end
  end

  defp spawn_notify_leave_status(scope, request, status) do
    request = Payroll.Repo.preload(request, [employee: :user, leave_type: []])
    employee_user_id = request.employee && request.employee.user_id
    leave_type_name = (request.leave_type && request.leave_type.name) || "leave"

    if employee_user_id do
      Task.start(fn ->
        Notifications.leave_status_changed(employee_user_id, Scope.company_id(scope), status, %{
          leave_type_name: leave_type_name,
          start_date: request.start_date,
          end_date: request.end_date,
          days: request.days,
          lop_days: request.lop_days
        })
      end)
    end
  end

  # Excludes Sundays + company holidays — weekly offs aren't leave days
  # and shouldn't burn quota. Pre-2026-05-18 this was a plain
  # `Date.diff + 1`, so applying for a week containing a Sunday counted
  # 7 days against quota.
  defp compute_days(%Scope{} = scope, s, e) when is_binary(s) and is_binary(e) do
    company_id = Scope.company_id(scope)

    with {:ok, sd} <- Date.from_iso8601(s),
         {:ok, ed} <- Date.from_iso8601(e) do
      Attendance.working_days_between(company_id, sd, ed)
    else
      _ -> Decimal.new(1)
    end
  end

  defp compute_days(_, _, _), do: Decimal.new(1)

  defp render_req(r) do
    # Surface a `can_withdraw` flag so the frontend Withdraw button
    # visibility matches the backend rule exactly (shift-start-aware
    # for same-day leaves). Falls back to false if the employee
    # struct isn't preloaded — defensive, list_leave_requests
    # preloads it now but a future caller might not.
    can_withdraw =
      case r.employee do
        %Payroll.HR.Employee{} = emp ->
          emp = Payroll.Repo.preload(emp, :company)
          Payroll.Attendance.can_employee_withdraw?(r, emp)

        _ ->
          false
      end

    %{
      id: r.id,
      start_date: r.start_date,
      end_date: r.end_date,
      days: r.days,
      lop_days: r.lop_days,
      status: r.status,
      reason: r.reason,
      can_withdraw: can_withdraw,
      leave_type:
        if(Ecto.assoc_loaded?(r.leave_type) and r.leave_type,
          do: %{id: r.leave_type.id, name: r.leave_type.name}
        ),
      employee: render_employee(r.employee)
    }
  end

  defp render_employee(%{id: _} = e) do
    %{
      id: e.id,
      employee_code: e.employee_code,
      name:
        case e.user do
          %{name: n} -> n
          _ -> nil
        end
    }
  end

  defp render_employee(_), do: nil

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
