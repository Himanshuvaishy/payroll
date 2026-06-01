defmodule PayrollWeb.AdminKioskController do
  @moduledoc """
  Admin-side management for Kiosk Mode. Lives under the authenticated
  admin pipeline so only an owner / admin can:

    * Generate a new kiosk token for a device
    * View all kiosks in their company
    * Revoke a kiosk token
    * Set / reset / remove an employee's 4-digit PIN

  HR role is NOT allowed to manage kiosks — kiosk tokens are a security
  surface (a leaked token = anyone can mark attendance for any employee
  whose PIN they guess), so we keep this admin/owner-only.

  Routes (admin pipeline, /api/v1/admin/kiosk):

      GET    /kiosks                       ← list tokens
      POST   /kiosks                       ← create { label }
      DELETE /kiosks/:id                   ← revoke
      PUT    /employees/:id/pin            ← set PIN { pin }
      DELETE /employees/:id/pin            ← remove PIN
  """

  use PayrollWeb, :controller

  alias Payroll.{Kiosk, Scope}

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      data = Kiosk.list_tokens(scope) |> Enum.map(&render_token/1)
      json(conn, %{data: data})
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Kiosk.create_token(scope, params) do
        {:ok, t} ->
          # Token plaintext returned ONCE here — admin needs to copy
          # it into the kiosk device. We don't show it again later
          # (only the first 8 chars are surfaced in the list view).
          conn
          |> put_status(:created)
          |> json(%{data: render_token(t, :include_full_token)})

        {:error, cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Kiosk.revoke_token(scope, parse_int(id)) do
        {:ok, _} -> send_resp(conn, :no_content, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def set_pin(%{assigns: %{scope: scope}} = conn, %{"id" => employee_id, "pin" => pin}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Kiosk.set_pin(scope, parse_int(employee_id), to_string(pin)) do
        {:ok, _} ->
          json(conn, %{ok: true})

        {:error, :employee_not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "employee_not_found"})

        {:error, %Ecto.Changeset{} = cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def remove_pin(%{assigns: %{scope: scope}} = conn, %{"id" => employee_id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Kiosk.remove_pin(scope, parse_int(employee_id)) do
        {:ok, _} -> send_resp(conn, :no_content, "")
        {:error, :employee_not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "employee_not_found"})
      end
    end
  end

  # ─────────────────── helpers ───────────────────

  defp render_token(t, mode \\ :list_view) do
    base = %{
      id: t.id,
      label: t.label,
      active: t.active,
      last_used_at: t.last_used_at,
      created_at: t.inserted_at,
      # Surface only a prefix in the list view so the bearer string
      # isn't broadcast in random page renders. Admin can revoke +
      # regenerate if they lose it.
      token_preview: String.slice(t.token, 0, 8) <> "…"
    }

    if mode == :include_full_token do
      Map.put(base, :token, t.token)
    else
      base
    end
  end

  defp parse_int(n) when is_integer(n), do: n
  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      :error -> nil
    end
  end
  defp parse_int(_), do: nil

  defp errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
