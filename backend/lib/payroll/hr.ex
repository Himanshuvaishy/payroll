defmodule Payroll.HR do
  @moduledoc """
  Employee directory: departments, designations, employees.
  All queries scoped by `Payroll.Scope`.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.{Department, Designation, Employee}

  # ----- Departments -----

  def list_departments(%Scope{} = scope) do
    from(d in Department, where: d.company_id == ^Scope.company_id(scope), order_by: d.name)
    |> Repo.all()
  end

  def create_department(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Department{}
    |> Department.changeset(attrs)
    |> Repo.insert()
  end

  # ----- Designations -----

  def list_designations(%Scope{} = scope) do
    from(d in Designation, where: d.company_id == ^Scope.company_id(scope), order_by: d.title)
    |> Repo.all()
  end

  def create_designation(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Designation{}
    |> Designation.changeset(attrs)
    |> Repo.insert()
  end

  # ----- Employees -----

  def list_employees(%Scope{} = scope) do
    # Sort alphabetically by user name (case-insensitive) so the admin
    # can scan the list naturally. Employees without a linked user (rare)
    # fall back to ordering by employee_code so they don't bunch at top.
    from(e in Employee,
      left_join: u in assoc(e, :user),
      where: e.company_id == ^Scope.company_id(scope),
      preload: [:user, :department, :designation, :manager],
      order_by: [
        asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
      ]
    )
    |> Repo.all()
  end

  def get_employee!(%Scope{} = scope, id) do
    from(e in Employee,
      where: e.company_id == ^Scope.company_id(scope) and e.id == ^id,
      preload: [:user, :department, :designation, :manager]
    )
    |> Repo.one!()
  end

  def get_employee_for_user(%Scope{} = scope, user_id) do
    from(e in Employee,
      where: e.company_id == ^Scope.company_id(scope) and e.user_id == ^user_id,
      preload: [:user, :department, :designation, :manager]
    )
    |> Repo.one()
  end

  @doc """
  Ensures the given user has an employee record at this company. If they
  don't (e.g. an admin/owner who registered the company but never had an
  employee row created), one is auto-provisioned with code OWNER-{user_id}
  and today as the joining date.
  """
  def ensure_employee_for_user(%Scope{} = scope, user) do
    case get_employee_for_user(scope, user.id) do
      nil ->
        # Owners aren't on payroll — they manage the company but don't earn a
        # salary or check in. Don't auto-create a record for them.
        if Scope.owner?(scope) do
          {:ok, nil}
        else
          attrs = %{
            "user_id" => user.id,
            "employee_code" => "EMP-#{user.id}",
            "date_of_joining" => Date.utc_today(),
            "status" => "active"
          }

          case create_employee(scope, attrs) do
            {:ok, emp} -> {:ok, Repo.preload(emp, [:user, :department, :designation, :manager])}
            err -> err
          end
        end

      emp ->
        {:ok, emp}
    end
  end

  def create_employee(%Scope{} = scope, attrs) do
    attrs = Map.put(stringify(attrs), "company_id", Scope.company_id(scope))

    %Employee{}
    |> Employee.changeset(attrs)
    |> Repo.insert()
  end

  def update_employee(%Scope{} = scope, %Employee{} = emp, attrs) do
    if emp.company_id == Scope.company_id(scope) do
      emp
      |> Employee.changeset(stringify(attrs))
      |> Repo.update()
    else
      {:error, :forbidden}
    end
  end

  @doc """
  Soft-delete: marks employee as resigned AND revokes their membership at this
  company so they can't log in to it anymore. The user's account in our system
  stays alive (so they can still access other companies they belong to).
  """
  def deactivate_employee(%Scope{} = scope, %Employee{} = emp) do
    if emp.company_id == Scope.company_id(scope) do
      Repo.transaction(fn ->
        with {:ok, updated_emp} <- emp |> Employee.changeset(%{"status" => "resigned"}) |> Repo.update() do
          # Also revoke the membership if any
          if emp.user_id do
            case Payroll.Accounts.get_membership(emp.company_id, emp.user_id) do
              nil -> :ok
              m -> Payroll.Accounts.revoke_membership(m)
            end
          end

          updated_emp
        else
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
    else
      {:error, :forbidden}
    end
  end

  @doc """
  Reverse `deactivate_employee/2`: marks employee `active` and reactivates membership.
  """
  def reactivate_employee(%Scope{} = scope, %Employee{} = emp) do
    if emp.company_id == Scope.company_id(scope) do
      Repo.transaction(fn ->
        with {:ok, updated_emp} <- emp |> Employee.changeset(%{"status" => "active"}) |> Repo.update() do
          if emp.user_id do
            case Repo.get_by(Payroll.Accounts.Membership,
                   company_id: emp.company_id,
                   user_id: emp.user_id
                 ) do
              nil -> :ok
              m -> Payroll.Accounts.reactivate_membership(m)
            end
          end

          updated_emp
        else
          {:error, cs} -> Repo.rollback(cs)
        end
      end)
    else
      {:error, :forbidden}
    end
  end

  defp stringify(%{__struct__: _} = m), do: Map.from_struct(m) |> stringify()

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
