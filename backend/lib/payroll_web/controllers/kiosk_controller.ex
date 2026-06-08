defmodule PayrollWeb.KioskController do
  @moduledoc """
  Public-ish endpoints for the Kiosk Mode app (the shared-phone
  attendance flow). The kiosk app authenticates with a bearer token
  in `Authorization: Bearer <kiosk_token>`. Each request also carries
  the picking employee's id + their 4-digit PIN.

  All actual attendance writes go through `Payroll.Kiosk` which
  delegates to `Payroll.Attendance.check_in/2` / `check_out/2` —
  same downstream cascade as the regular per-user app flow.

  Routes (mounted in router.ex under `/api/v1/kiosk`):

      GET    /roster                   ← list employees + PIN status
      POST   /check-in                  ← {employee_id, pin, selfie, lat, lng}
      POST   /check-out                 ← {employee_id, pin, selfie, lat, lng}

  Admin-side kiosk token + PIN management lives in
  PayrollWeb.AdminKioskController (mounted under /api/v1/admin/kiosk).
  """

  use PayrollWeb, :controller

  alias Payroll.{Kiosk, HR}

  # Pull the bearer from the Authorization header and authenticate it
  # against `kiosk_tokens`. Plug-style assign so action handlers can
  # use `conn.assigns.kiosk` directly.
  plug :authenticate_kiosk

  def roster(%{assigns: %{kiosk: token}} = conn, _params) do
    json(conn, %{data: Kiosk.list_roster(token)})
  end

  def check_in(%{assigns: %{kiosk: token}} = conn, params) do
    employee_id = parse_int(params["employee_id"])
    pin = to_string(params["pin"] || "")
    attendance_attrs = build_attendance_attrs(params, pin)

    case Kiosk.check_in_via_kiosk(token, employee_id, attendance_attrs) do
      {:ok, log} ->
        conn
        |> put_status(:created)
        |> json(%{data: render_log(log)})

      {:error, :no_pin_set} ->
        conn
        |> put_status(:precondition_failed)
        |> json(%{error: "pin_not_set",
                  message: "Ask your admin to set your PIN before using kiosk mode."})

      {:error, {:locked, until}} ->
        conn
        |> put_status(:too_many_requests)
        |> json(%{error: "pin_locked",
                  message: "Too many wrong PIN attempts. Try again in a few minutes.",
                  retry_after: until})

      {:error, {:wrong_pin, remaining}} ->
        conn
        |> put_status(:unauthorized)
        |> json(%{error: "wrong_pin",
                  attempts_remaining: remaining,
                  message: "Wrong PIN. #{remaining} attempt(s) left before lockout."})

      {:error, :employee_not_in_kiosk_company} ->
        conn
        |> put_status(:forbidden)
        |> json(%{error: "employee_not_in_kiosk_company",
                  message: "This employee doesn't belong to this kiosk's company."})

      {:error, {:already_checked_in, _existing}} ->
        conn
        |> put_status(:conflict)
        |> json(%{error: "already_checked_in"})

      {:error, {:already_completed_today, _completed}} ->
        conn
        |> put_status(:conflict)
        |> json(%{error: "already_completed_today"})

      {:error, :needs_reason} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "needs_reason",
                  message: "Late check-in needs a reason. Resubmit with `late_reason` field."})

      {:error, reason} when is_atom(reason) ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: Atom.to_string(reason)})

      {:error, %Ecto.Changeset{} = cs} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{errors: errors(cs)})

      {:error, other} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: inspect(other)})
    end
  end

  def check_out(%{assigns: %{kiosk: token}} = conn, params) do
    employee_id = parse_int(params["employee_id"])
    pin = to_string(params["pin"] || "")
    attendance_attrs = build_attendance_attrs(params, pin)

    case Kiosk.check_out_via_kiosk(token, employee_id, attendance_attrs) do
      {:ok, log} ->
        json(conn, %{data: render_log(log)})

      {:error, :no_active_check_in} ->
        conn
        |> put_status(:conflict)
        |> json(%{error: "no_active_check_in"})

      {:error, :no_pin_set} ->
        conn
        |> put_status(:precondition_failed)
        |> json(%{error: "pin_not_set"})

      {:error, {:locked, _}} ->
        conn |> put_status(:too_many_requests) |> json(%{error: "pin_locked"})

      {:error, {:wrong_pin, remaining}} ->
        conn |> put_status(:unauthorized) |> json(%{error: "wrong_pin", attempts_remaining: remaining})

      {:error, :employee_not_in_kiosk_company} ->
        conn |> put_status(:forbidden) |> json(%{error: "employee_not_in_kiosk_company"})

      # Kitchen kiosk also enforces the 8-hour minimum. The shared-
      # phone client (Flutter KioskScreen) handles the prompt by
      # popping the same reason dialog as the personal app, then re-
      # submits the check-out with `early_checkout_reason` filled in.
      {:error, {:early_checkout_reason_required, %{hours_worked: hw, required_hours: rh}}} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "early_checkout_reason_required",
          hours_worked: Float.round(hw, 2),
          required_hours: rh,
          message:
            "Only #{:erlang.float_to_binary(hw, decimals: 1)} hours worked. " <>
              "Please add a reason for leaving before #{rh} hours."
        })

      {:error, reason} when is_atom(reason) ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: Atom.to_string(reason)})

      {:error, other} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: inspect(other)})
    end
  end

  # ─────────────────── Plug + helpers ───────────────────

  defp authenticate_kiosk(conn, _opts) do
    with [bearer | _] <- Plug.Conn.get_req_header(conn, "authorization"),
         "Bearer " <> token_value <- bearer,
         {:ok, kiosk_token} <- Kiosk.authenticate_token(token_value) do
      Plug.Conn.assign(conn, :kiosk, kiosk_token)
    else
      _ ->
        conn
        |> put_status(:unauthorized)
        |> json(%{error: "invalid_kiosk_token"})
        |> halt()
    end
  end

  defp build_attendance_attrs(params, pin) do
    # Keep keys the same shape Attendance.check_in/2 already expects.
    # We pass `pin` through so the Kiosk module can verify it; it gets
    # stripped before delegating to Attendance.
    %{
      "selfie" => params["selfie"],
      "latitude" => params["latitude"],
      "longitude" => params["longitude"],
      "accuracy" => params["accuracy"],
      "late_reason" => params["late_reason"],
      "pin" => pin
    }
  end

  defp parse_int(n) when is_integer(n), do: n

  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      :error -> nil
    end
  end

  defp parse_int(_), do: nil

  defp render_log(log) do
    %{
      id: log.id,
      employee_id: log.employee_id,
      check_in_at: log.check_in_at,
      check_out_at: log.check_out_at,
      work_date: log.work_date,
      review_status: log.review_status,
      late_after_at_check_in: log.late_after_at_check_in
    }
  end

  defp errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
