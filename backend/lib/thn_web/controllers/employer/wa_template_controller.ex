defmodule ThnWeb.Employer.WaTemplateController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Companies
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      %{company: company, membership_role: _role} ->
        # Make sure defaults exist on first load
        _ = Companies.seed_default_wa_templates(company.id)
        list = Companies.list_wa_templates(company.id)
        json(conn, %{data: Enum.map(list, &JSONHelpers.wa_template/1)})
    end
  end

  def create(conn, params) do
    with %{company: company, membership_role: role} <- current_company(conn),
         true <- Companies.can?(role, :manage_templates) || {:error, :forbidden} do
      attrs = Map.put(params, "company_id", company.id)

      case Companies.create_wa_template(attrs) do
        {:ok, t} -> conn |> put_status(201) |> json(%{data: JSONHelpers.wa_template(t)})
        {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
      end
    else
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  def update(conn, %{"id" => id} = params) do
    with %{company: company, membership_role: role} <- current_company(conn),
         true <- Companies.can?(role, :manage_templates) || {:error, :forbidden},
         t <- Companies.get_wa_template!(id),
         true <- t.company_id == company.id || {:error, :forbidden},
         {:ok, updated} <- Companies.update_wa_template(t, Map.drop(params, ["id"])) do
      json(conn, %{data: JSONHelpers.wa_template(updated)})
    else
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  def delete(conn, %{"id" => id}) do
    with %{company: company, membership_role: role} <- current_company(conn),
         true <- Companies.can?(role, :manage_templates) || {:error, :forbidden},
         t <- Companies.get_wa_template!(id),
         true <- t.company_id == company.id || {:error, :forbidden},
         {:ok, _} <- Companies.delete_wa_template(t) do
      json(conn, %{ok: true})
    else
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)
    Companies.primary_company_membership(user.id)
  end

  defp errors(cs) do
    case cs do
      %Ecto.Changeset{} -> Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
      _ -> %{}
    end
  end
end
