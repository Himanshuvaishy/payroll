defmodule PayrollWeb.CompanyController do
  use PayrollWeb, :controller
  alias Payroll.{Repo, Scope}
  alias Payroll.Accounts.Company

  # GET /api/v1/company — show the current company profile
  def show(%{assigns: %{scope: scope}} = conn, _params) do
    case scope.company do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "no_company"})

      company ->
        json(conn, %{data: render_company(company)})
    end
  end

  # PATCH /api/v1/company — admin/owner only
  def update(%{assigns: %{scope: scope}} = conn, params) do
    cond do
      not Scope.admin?(scope) ->
        conn |> put_status(:forbidden) |> json(%{error: "admin_only"})

      is_nil(scope.company) ->
        conn |> put_status(:not_found) |> json(%{error: "no_company"})

      true ->
        # Strip slug from incoming params — we don't let admins change a
        # slug that's already in URLs.
        attrs = Map.drop(params, ["slug", :slug])

        case scope.company
             |> Company.changeset(attrs)
             |> Repo.update() do
          {:ok, updated} ->
            json(conn, %{data: render_company(updated)})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
    end
  end

  defp render_company(c) do
    %{
      id: c.id,
      name: c.name,
      slug: c.slug,
      pan: c.pan,
      gstin: c.gstin,
      country: c.country,
      currency: c.currency,
      work_start_time: c.work_start_time,
      late_after_time: c.late_after_time,
      morning_start_time: c.morning_start_time,
      morning_late_after_time: c.morning_late_after_time,
      evening_start_time: c.evening_start_time,
      evening_late_after_time: c.evening_late_after_time,
      tech_start_time: c.tech_start_time,
      tech_late_after_time: c.tech_late_after_time,
      ops_start_time: c.ops_start_time,
      ops_late_after_time: c.ops_late_after_time,
      weekly_off_days: c.weekly_off_days || [7],
      inserted_at: c.inserted_at
    }
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
