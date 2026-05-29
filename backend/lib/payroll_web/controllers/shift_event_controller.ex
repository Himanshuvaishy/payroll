defmodule PayrollWeb.ShiftEventController do
  @moduledoc """
  Admin-only CRUD for one-day "event shifts" — a special shift that
  exists for a single calendar date with explicitly assigned
  employees. Tomorrow the regular AM/PM/Tech/Ops shifts resume
  automatically (the per-day overrides only apply to event_date).

  Per Shashank 2026-05-28: the owner needs to spin up a custom shift
  for a particular day (e.g. "Catering Saturday, 10–7, these 8 staff")
  without permanently changing the recurring shift definitions.

  Routes (admin pipeline):

      GET    /api/v1/admin/shift-events?from=YYYY-MM-DD&to=YYYY-MM-DD
      POST   /api/v1/admin/shift-events
      DELETE /api/v1/admin/shift-events/:id
  """

  use PayrollWeb, :controller

  alias Payroll.{Scope, Shifts}

  def index(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      today = Date.utc_today()
      default_from = today
      default_to = Date.add(today, 30)

      from_date = parse_date(params["from"]) || default_from
      to_date = parse_date(params["to"]) || default_to

      data =
        Shifts.list_event_shifts(scope, from_date, to_date)
        |> Enum.map(&render_event_shift/1)

      json(conn, %{data: data})
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      attrs = %{
        "event_date" => parse_date(params["event_date"]),
        "name" => params["name"],
        "start_time" => params["start_time"],
        "end_time" => params["end_time"],
        "late_after_time" => params["late_after_time"],
        "emoji" => params["emoji"],
        # Optional per-event SMS-fire times (HH:MM IST). When blank /
        # omitted, the cron falls back to start_time + 1h / end_time + 1h.
        "check_in_snapshot_at" => params["check_in_snapshot_at"],
        "check_out_snapshot_at" => params["check_out_snapshot_at"],
        "employee_ids" => parse_employee_ids(params["employee_ids"])
      }

      case Shifts.create_event_shift(scope, attrs) do
        {:ok, %Payroll.Shifts.Shift{} = shift} ->
          # Fetch with participants so the client gets the same shape
          # as `index` returns.
          [hydrated] =
            Shifts.list_event_shifts(scope, shift.event_date, shift.event_date)
            |> Enum.filter(&(&1.shift.id == shift.id))

          conn |> put_status(:created) |> json(%{data: render_event_shift(hydrated)})

        {:error, %Ecto.Changeset{} = cs} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: errors(cs)})

        {:error, reason} when is_binary(reason) ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: reason})

        {:error, reason} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: to_string(reason)})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Shifts.delete_event_shift(scope, parse_int(id)) do
        {:ok, _shift} ->
          send_resp(conn, :no_content, "")

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, :not_event_shift} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: "not_an_event_shift"})

        {:error, reason} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: to_string(reason)})
      end
    end
  end

  # ───────────────────────── private helpers ─────────────────────────

  defp render_event_shift(%{shift: shift, employee_ids: employee_ids}) do
    %{
      id: shift.id,
      code: shift.code,
      name: shift.name,
      emoji: shift.emoji,
      event_date: shift.event_date,
      start_time: shift.start_time,
      late_after_time: shift.late_after_time,
      end_time: shift.end_time,
      # NULL ⇒ frontend should show the default (start+1h / end+1h)
      # as a placeholder so the owner knows when SMS would fire today
      # without picking a custom time.
      check_in_snapshot_at: shift.check_in_snapshot_at,
      check_out_snapshot_at: shift.check_out_snapshot_at,
      employee_ids: employee_ids
    }
  end

  defp parse_date(d) when is_binary(d) and d != "" do
    case Date.from_iso8601(d) do
      {:ok, parsed} -> parsed
      _ -> nil
    end
  end

  defp parse_date(%Date{} = d), do: d
  defp parse_date(_), do: nil

  defp parse_int(n) when is_integer(n), do: n

  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      _ -> nil
    end
  end

  defp parse_int(_), do: nil

  # Accepts the field as either a JSON array of ints or a list of
  # strings (depending on how the client serialised the multipart /
  # JSON body).
  defp parse_employee_ids(nil), do: []
  defp parse_employee_ids([]), do: []

  defp parse_employee_ids(ids) when is_list(ids) do
    ids
    |> Enum.map(&parse_int/1)
    |> Enum.reject(&is_nil/1)
  end

  defp parse_employee_ids(_), do: []

  defp errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
