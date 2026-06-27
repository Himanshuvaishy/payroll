defmodule PayrollWeb.PayrollController do
  use PayrollWeb, :controller

  alias Payroll.{HR, Payroll, Scope}

  def list_runs(%{assigns: %{scope: scope}} = conn, _params) do
    json(conn, %{data: Enum.map(Payroll.list_pay_runs(scope), &render_run/1)})
  end

  def create_run(%{assigns: %{scope: scope}} = conn, %{"period_start" => s, "period_end" => e}) do
    require_admin(conn, scope, fn ->
      with {:ok, start_d} <- Date.from_iso8601(s),
           {:ok, end_d} <- Date.from_iso8601(e),
           {:ok, run} <- Payroll.create_pay_run(scope, %{period_start: start_d, period_end: end_d}) do
        conn |> put_status(:created) |> json(%{data: render_run(run)})
      else
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "invalid_run"})
      end
    end)
  end

  def generate(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    require_admin(conn, scope, fn ->
      run = Payroll.get_pay_run!(scope, id)

      case Payroll.generate_payslips(scope, run) do
        {:ok, _} ->
          json(conn, %{ok: true, payslips: length(Payroll.list_payslips(scope, pay_run_id: run.id))})

        # Pending late check-ins block payroll generation. The frontend
        # uses `kind: "pending_late_reviews"` to render an inline
        # decision dialog (Approve / Half-day / Absent buttons per row)
        # and re-tries POST /pay-runs/:id/generate once the list is
        # empty. See Payroll.list_pending_reviews_for_period/3.
        {:error, :pending_late_reviews, rows} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{
            error: "pending_late_reviews",
            kind: "pending_late_reviews",
            count: length(rows),
            pending: Enum.map(rows, &render_pending_review/1)
          })

        {:error, reason} ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: inspect(reason)})
      end
    end)
  end

  defp render_pending_review(row) do
    %{
      id: row.id,
      employee_id: row.employee_id,
      employee_code: row.employee_code,
      employee_name: row.employee_name,
      work_date: row.work_date,
      check_in_at: row.check_in_at,
      late_reason: row.late_reason,
      hours_pending: row.hours_pending && Float.round(row.hours_pending * 1.0, 1)
    }
  end

  def lock(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    require_admin(conn, scope, fn ->
      run = Payroll.get_pay_run!(scope, id)

      case Payroll.lock_pay_run(scope, run) do
        {:ok, run} -> json(conn, %{data: render_run(run)})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_lock"})
      end
    end)
  end

  def my_payslips(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        json(conn, %{data: []})

      emp ->
        slips = Payroll.list_payslips(scope, employee_id: emp.id)
        json(conn, %{data: Enum.map(slips, &render_payslip/1)})
    end
  end

  def list_payslips(%{assigns: %{scope: scope}} = conn, params) do
    require_admin(conn, scope, fn ->
      opts =
        []
        |> maybe_add(:employee_id, params["employee_id"])
        |> maybe_add(:pay_run_id, params["pay_run_id"])

      json(conn, %{data: Enum.map(Payroll.list_payslips(scope, opts), &render_payslip/1)})
    end)
  end

  # POST /payslips/:payslip_id/adjustments — add a one-off bonus/deduction to a
  # single employee's payslip in a draft run.
  def add_adjustment(%{assigns: %{scope: scope}} = conn, %{"payslip_id" => pid} = params) do
    require_admin(conn, scope, fn ->
      case Payroll.add_payslip_adjustment(scope, pid, params) do
        {:ok, _} ->
          json(conn, %{ok: true})

        {:error, :run_not_draft} ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "run_not_draft", message: "Only draft pay runs can be edited."})

        {:error, :forbidden} ->
          conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, %Ecto.Changeset{}} ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "invalid", message: "Enter a label and a numeric amount."})

        _ ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_add"})
      end
    end)
  end

  # DELETE /payslip-items/:id — remove a manual line (draft runs only).
  def delete_payslip_item(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    require_admin(conn, scope, fn ->
      case Payroll.delete_payslip_item(scope, id) do
        {:ok, _} ->
          json(conn, %{ok: true})

        {:error, :run_not_draft} ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "run_not_draft", message: "Only draft pay runs can be edited."})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        _ ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end)
  end

  # DELETE /pay-runs/:id — delete a draft run + its payslips (locked/paid kept).
  def delete_run(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    require_admin(conn, scope, fn ->
      run = Payroll.get_pay_run!(scope, id)

      case Payroll.delete_pay_run(scope, run) do
        {:ok, _} ->
          json(conn, %{ok: true})

        {:error, :run_not_draft} ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "run_not_draft", message: "Only draft runs can be deleted; locked/paid runs are kept for the record."})

        _ ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end)
  end

  defp maybe_add(opts, _, nil), do: opts
  defp maybe_add(opts, _, ""), do: opts
  defp maybe_add(opts, key, val), do: Keyword.put(opts, key, val)

  defp require_admin(conn, scope, fun) do
    if Scope.admin?(scope) do
      fun.()
    else
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    end
  end

  defp render_run(r) do
    %{
      id: r.id,
      period_start: r.period_start,
      period_end: r.period_end,
      status: r.status,
      locked_at: r.locked_at,
      paid_at: r.paid_at
    }
  end

  defp render_payslip(p) do
    %{
      id: p.id,
      pay_run_id: p.pay_run_id,
      employee_id: p.employee_id,
      gross: p.gross,
      deductions: p.deductions,
      net: p.net,
      snapshot: p.snapshot,
      employee:
        if(Ecto.assoc_loaded?(p.employee) and p.employee,
          do: %{id: p.employee.id, employee_code: p.employee.employee_code}
        ),
      items:
        if(Ecto.assoc_loaded?(p.payslip_items),
          do: Enum.map(p.payslip_items, &Map.take(&1, [:code, :label, :kind, :amount]))
        )
    }
  end
end
