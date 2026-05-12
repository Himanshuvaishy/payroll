defmodule Payroll.Tax do
  import Ecto.Query
  alias Payroll.{Repo, Scope}
  alias Payroll.HR.Employee
  alias Payroll.Tax.{ITDeclaration, DeclarationItem}

  def get_or_create_declaration(%Scope{} = _scope, employee_id, financial_year, regime \\ "new") do
    case Repo.get_by(ITDeclaration, employee_id: employee_id, financial_year: financial_year) do
      nil ->
        %ITDeclaration{}
        |> ITDeclaration.changeset(%{
          employee_id: employee_id,
          financial_year: financial_year,
          regime: regime
        })
        |> Repo.insert()

      d ->
        {:ok, d}
    end
  end

  def list_declarations(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]

    query =
      from(d in ITDeclaration,
        join: e in Employee,
        on: d.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: d.financial_year],
        preload: [:declaration_items]
      )

    query = if employee_id, do: from(d in query, where: d.employee_id == ^employee_id), else: query
    Repo.all(query)
  end

  def add_item(declaration_id, attrs) do
    attrs = Map.put(stringify(attrs), "it_declaration_id", declaration_id)

    %DeclarationItem{}
    |> DeclarationItem.changeset(attrs)
    |> Repo.insert()
  end

  defp stringify(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
