defmodule Payroll.HR.Templates do
  @moduledoc """
  CRUD + (basic) merge rendering for HR message templates. The
  controller layer is PayrollWeb.AdminTemplateController; this module
  stays scope-aware so a viewer in company A can never read or mutate
  company B's templates.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.HR.Template

  @doc """
  All templates for the requester's company, ordered by category then
  title for a stable list-page render. Inactive ones included — the
  UI shows them dimmed.
  """
  def list(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(t in Template,
      where: t.company_id == ^company_id,
      order_by: [asc: t.category, asc: t.title]
    )
    |> Repo.all()
  end

  def get!(%Scope{} = scope, id) do
    company_id = Scope.company_id(scope)

    from(t in Template,
      where: t.company_id == ^company_id and t.id == ^id
    )
    |> Repo.one!()
  end

  def get_by_code(%Scope{} = scope, code) when is_binary(code) do
    company_id = Scope.company_id(scope)

    from(t in Template,
      where: t.company_id == ^company_id and t.code == ^code
    )
    |> Repo.one()
  end

  def create(%Scope{} = scope, attrs) do
    %Template{}
    |> Template.changeset(
      attrs
      |> stringify()
      |> Map.put("company_id", Scope.company_id(scope))
    )
    |> Repo.insert()
  end

  def update(%Scope{} = scope, id, attrs) do
    template = get!(scope, id)
    # Don't let an admin in this company move the row to a different
    # company by passing company_id in attrs.
    safe_attrs = attrs |> stringify() |> Map.delete("company_id")

    template
    |> Template.changeset(safe_attrs)
    |> Repo.update()
  end

  def delete(%Scope{} = scope, id) do
    template = get!(scope, id)
    Repo.delete(template)
  end

  @doc """
  Render `body` against a merge map. Replaces `{{path.to.field}}`
  occurrences with stringified values. Unknown placeholders are left
  intact so the admin can spot them in the preview. Case-sensitive on
  the placeholder path.

  Example:
    iex> render("Hi {{employee.name}} — joining {{employee.date_of_joining}}",
    ...>        %{"employee" => %{"name" => "Sagar", "date_of_joining" => "2026-06-02"}})
    "Hi Sagar — joining 2026-06-02"
  """
  def render(body, merge) when is_binary(body) and is_map(merge) do
    Regex.replace(~r/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/, body, fn match, path ->
      case lookup(merge, String.split(path, ".")) do
        nil -> match
        val -> to_string(val)
      end
    end)
  end

  defp lookup(_, []), do: nil

  defp lookup(map, [key]) when is_map(map) do
    Map.get(map, key) || Map.get(map, String.to_atom(key))
  end

  defp lookup(map, [key | rest]) when is_map(map) do
    sub = Map.get(map, key) || Map.get(map, String.to_atom(key))
    if is_map(sub), do: lookup(sub, rest), else: nil
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn {k, v} -> {to_string(k), v} end)
  end

  defp stringify(other), do: other
end
