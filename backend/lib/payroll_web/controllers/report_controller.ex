defmodule PayrollWeb.ReportController do
  use PayrollWeb, :controller

  alias Payroll.Scope
  alias Payroll.Reports

  @doc """
  Admin-only late-coming report. Aggregates per-employee late
  check-ins for the given date range, shift-override aware.

      GET /api/v1/admin/reports/late?from=2026-05-01&to=2026-05-23&team=kitchen

  Query params (all optional):
    * `from` — ISO date; defaults to 30 days before `to`
    * `to`   — ISO date; defaults to today (IST)
    * `team` — case-insensitive department name; "all" / unset = no filter
    * `include_resigned` — "true" to include resigned/terminated staff

  Response (JSON):
      {
        "data": {
          "period": {"from": "2026-04-23", "to": "2026-05-23"},
          "employees": [...],
          "summary": {...}
        }
      }
  """
  def late_coming(%{assigns: %{scope: scope}} = conn, params) do
    # viewer? — owner/admin/hr can read the late-coming report. The
    # report is purely informational (no actions on individual rows
    # from this endpoint), so loosening it to HR is safe.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      today_ist = today_ist()

      to = parse_date(params["to"], today_ist)
      from = parse_date(params["from"], Date.add(to, -30))

      # Guard against `from > to` — easy footgun if the UI hands us
      # the dates in the wrong order. Swap silently instead of 500ing.
      {from, to} = if Date.compare(from, to) == :gt, do: {to, from}, else: {from, to}

      report =
        Reports.late_coming_report(scope,
          from: from,
          to: to,
          team: params["team"],
          include_resigned: params["include_resigned"] == "true"
        )

      json(conn, %{data: report})
    end
  end

  defp parse_date(nil, default), do: default
  defp parse_date("", default), do: default

  defp parse_date(str, default) when is_binary(str) do
    case Date.from_iso8601(str) do
      {:ok, d} -> d
      _ -> default
    end
  end

  defp today_ist do
    DateTime.utc_now()
    |> DateTime.add(5 * 3600 + 30 * 60, :second)
    |> DateTime.to_date()
  end
end
