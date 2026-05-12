defmodule Payroll.Reimbursements do
  import Ecto.Query
  alias Payroll.{Repo, Scope}
  alias Payroll.HR.Employee
  alias Payroll.Reimbursements.Claim

  def list_claims(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]

    query =
      from(c in Claim,
        join: e in Employee,
        on: c.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: c.inserted_at],
        preload: [employee: :user]
      )

    query = if employee_id, do: from(c in query, where: c.employee_id == ^employee_id), else: query
    Repo.all(query)
  end

  def create_claim(%Scope{} = _scope, attrs) do
    %Claim{}
    |> Claim.changeset(stringify(attrs))
    |> Repo.insert()
  end

  def update_status(claim_id, status, approver_id) when status in ~w(approved rejected paid) do
    case Repo.get(Claim, claim_id) do
      nil -> {:error, :not_found}
      c -> c |> Claim.changeset(%{"status" => status, "approver_id" => approver_id}) |> Repo.update()
    end
  end

  defp stringify(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
