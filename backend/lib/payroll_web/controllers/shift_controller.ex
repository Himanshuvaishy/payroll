defmodule PayrollWeb.ShiftController do
  @moduledoc """
  CRUD over per-company shifts. Admin-only — checked at the context
  layer (Payroll.Shifts) too as a defence-in-depth so direct rpc
  calls or other entry points can't bypass the role check.
  """

  use PayrollWeb, :controller

  alias Payroll.Scope
  alias Payroll.Shifts

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    shifts = Shifts.list_active(scope) |> Enum.map(&render_shift/1)
    json(conn, %{data: shifts})
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Shifts.create_shift(scope, params) do
        {:ok, s} ->
          json(conn, %{data: render_shift(s)})

        {:error, cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  def update(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      shift = Shifts.get_shift!(scope, id)

      case Shifts.update_shift(scope, shift, Map.delete(params, "id")) do
        {:ok, s} ->
          json(conn, %{data: render_shift(s)})

        {:error, cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      shift = Shifts.get_shift!(scope, id)

      case Shifts.delete_shift(scope, shift) do
        {:ok, _} ->
          json(conn, %{data: %{ok: true}})

        {:error, {:employees_assigned, n}} ->
          conn
          |> put_status(:conflict)
          |> json(%{
            error: "employees_assigned",
            count: n,
            message:
              "#{n} active employee#{if n == 1, do: "", else: "s"} still on this shift. " <>
                "Move them to another shift first, then delete."
          })

        {:error, cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: changeset_errors(cs)})
      end
    end
  end

  defp render_shift(s) do
    %{
      id: s.id,
      code: s.code,
      name: s.name,
      emoji: s.emoji,
      start_time: s.start_time,
      late_after_time: s.late_after_time,
      end_time: s.end_time,
      sort_order: s.sort_order,
      active: s.active
    }
  end

  defp changeset_errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
