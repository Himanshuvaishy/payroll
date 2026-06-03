defmodule PayrollWeb.DepartmentController do
  @moduledoc """
  Admin CRUD for teams (called "departments" at the schema level —
  matches the long-standing HR vocabulary). User-facing label is
  "Team" because that's how Salad House owners talk about them.

  Adding a team here unlocks the team-selector in the invite wizard
  and gives admins a place to view members.
  """
  use PayrollWeb, :controller

  alias Payroll.{HR, Scope}

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    departments = HR.list_departments(scope)

    # Member counts in one shot so the admin sees team size at a glance.
    import Ecto.Query
    company_id = Scope.company_id(scope)

    counts =
      from(e in Payroll.HR.Employee,
        where:
          e.company_id == ^company_id and e.status == "active" and
            not is_nil(e.department_id),
        group_by: e.department_id,
        select: {e.department_id, count(e.id)}
      )
      |> Payroll.Repo.all()
      |> Map.new()

    data =
      Enum.map(departments, fn d ->
        %{
          id: d.id,
          name: d.name,
          code: d.code,
          active_member_count: Map.get(counts, d.id, 0)
        }
      end)

    json(conn, %{data: data})
  end

  def show(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    case HR.get_department(scope, id) do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "not_found"})

      d ->
        members = HR.list_employees_in_department(scope, d.id)

        json(conn, %{
          data: %{
            id: d.id,
            name: d.name,
            code: d.code,
            members:
              Enum.map(members, fn e ->
                %{
                  id: e.id,
                  employee_code: e.employee_code,
                  shift: e.shift,
                  status: e.status,
                  name: e.user && e.user.name,
                  email: e.user && e.user.email,
                  phone: e.user && e.user.phone,
                  designation: e.designation && e.designation.title
                }
              end)
          }
        })
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not can_manage?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case HR.create_department(scope, params) do
        {:ok, d} ->
          conn
          |> put_status(:created)
          |> json(%{data: %{id: d.id, name: d.name, code: d.code}})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not can_manage?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case HR.update_department(scope, id, Map.drop(params, ["id"])) do
        {:ok, d} ->
          json(conn, %{data: %{id: d.id, name: d.name, code: d.code}})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not can_manage?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case HR.delete_department(scope, id) do
        {:ok, _} -> send_resp(conn, :no_content, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end
  end

  # POST /api/v1/departments/:id/members — bulk-assign existing
  # employees into this team. Body: `%{"employee_ids" => [1, 2, 3]}`.
  # Idempotent — assigning someone who's already in the team is a no-op.
  def add_members(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not can_manage?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case HR.get_department(scope, id) do
        nil ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        d ->
          ids =
            case params["employee_ids"] do
              list when is_list(list) ->
                Enum.map(list, fn v ->
                  case v do
                    n when is_integer(n) -> n
                    s when is_binary(s) -> String.to_integer(s)
                  end
                end)

              _ ->
                []
            end

          import Ecto.Query
          company_id = Scope.company_id(scope)

          {count, _} =
            from(e in Payroll.HR.Employee,
              where: e.company_id == ^company_id and e.id in ^ids
            )
            |> Payroll.Repo.update_all(set: [department_id: d.id])

          json(conn, %{data: %{updated: count}})
      end
    end
  end

  # Owners + admins + HR can manage teams (added HR 2026-06-03 — per
  # Shashank, Om handles team-org admin in practice and shouldn't have
  # to ping the owner for a Kitchen/Tech reshuffle). This intentionally
  # broadens the standard Scope.admin? guard for THIS controller only —
  # most other write surfaces (payroll, leave-policy, etc.) stay
  # owner+admin only.
  defp can_manage?(scope) do
    role = scope && scope.role
    role in ["owner", "admin", "hr"]
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
