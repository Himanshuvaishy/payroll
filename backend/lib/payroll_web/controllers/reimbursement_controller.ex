defmodule PayrollWeb.ReimbursementController do
  use PayrollWeb, :controller

  alias Payroll.{HR, Notifications, Reimbursements, Repo, Scope}

  def index(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    # Admins see all claims by default; pass ?mine=true to scope to themselves.
    # Non-admins always see only their own.
    mine_only? = params["mine"] == "true" or not Scope.admin?(scope)

    opts =
      if mine_only? do
        case HR.get_employee_for_user(scope, user.id) do
          nil -> [employee_id: -1]
          emp -> [employee_id: emp.id]
        end
      else
        []
      end

    json(conn, %{data: Enum.map(Reimbursements.list_claims(scope, opts), &render_claim/1)})
  end

  def create(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "no_employee_record"})

      emp ->
        attrs = %{
          "employee_id" => emp.id,
          "category" => params["category"],
          "amount" => params["amount"],
          "description" => params["description"]
        }

        case Reimbursements.create_claim(scope, attrs) do
          {:ok, c} ->
            # Background-notify admins so the response stays fast even if
            # WhatsApp/SMS providers are slow.
            spawn_notify_reimbursement(scope, Repo.preload(c, employee: :user))
            conn |> put_status(:created) |> json(%{data: render_claim(c)})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
    end
  end

  def update_status(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id, "status" => status}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      approver = HR.get_employee_for_user(scope, user.id)

      case Reimbursements.update_status(id, status, approver && approver.id) do
        {:ok, c} -> json(conn, %{data: render_claim(c)})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_update"})
      end
    end
  end

  defp render_claim(c) do
    %{
      id: c.id,
      category: c.category,
      amount: c.amount,
      status: c.status,
      description: c.description,
      employee: render_employee(c.employee),
      inserted_at: c.inserted_at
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
        end,
      email:
        case e.user do
          %{email: m} -> m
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

  defp spawn_notify_reimbursement(scope, claim) do
    company_id = Scope.company_id(scope)
    employee_name = claim.employee && claim.employee.user && claim.employee.user.name

    Task.start(fn ->
      try do
        Notifications.reimbursement_submitted(company_id, %{
          claim_id: claim.id,
          employee_id: claim.employee_id,
          employee_name: employee_name,
          employee_code: claim.employee && claim.employee.employee_code,
          category: claim.category,
          amount: claim.amount,
          description: claim.description
        })
      rescue
        e ->
          require Logger
          Logger.error("[Reimbursement notify] #{Exception.message(e)}")
      end
    end)
  end
end
