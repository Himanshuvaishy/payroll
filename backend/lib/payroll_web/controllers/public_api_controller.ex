defmodule PayrollWeb.PublicApiController do
  @moduledoc """
  Read-only public API exposed to the Salad House task manager
  (task.amigo.gg). All routes go through `Plugs.TaskManagerAuth` and
  `Plugs.RateLimit` (see router). Only the bare-minimum fields are
  returned: no email, phone, employee_code, salary, IDs, etc. — just
  what the task generator needs to decide whether to skip an employee.
  """

  use PayrollWeb, :controller
  require Logger

  import Ecto.Query

  alias Payroll.Repo
  alias Payroll.Accounts.Company
  alias Payroll.Attendance.{AttendanceLog, LeaveRequest, LeaveType}
  alias Payroll.HR.Employee
  alias Payroll.Accounts.User

  @doc """
  GET /api/v1/absences?date=YYYY-MM-DD

  Returns every active employee in the company who is NOT going to be at
  work on that date. Includes:
    * AttendanceLog with `review_status` in ("absent", "half_day")
    * LeaveRequest with status="approved" that covers the date
      (returned as status="absent" with the leave reason)
  """
  def absences(%{assigns: %{tm_company: %Company{} = company}} = conn, params) do
    case parse_date(params["date"]) do
      {:ok, date} ->
        Logger.info(
          "[TM-API] absences company=#{company.slug} date=#{date} ip=#{client_ip(conn)}"
        )

        absent_logs =
          from(a in AttendanceLog,
            join: e in Employee,
            on: a.employee_id == e.id,
            left_join: u in User,
            on: u.id == e.user_id,
            where:
              e.company_id == ^company.id and
                e.status == "active" and
                a.work_date == ^date and
                a.review_status in ["absent", "half_day"],
            select: %{
              name: u.name,
              employee_code: e.employee_code,
              status: a.review_status,
              reason: a.late_reason
            }
          )
          |> Repo.all()

        on_leave =
          from(r in LeaveRequest,
            join: e in Employee,
            on: r.employee_id == e.id,
            left_join: u in User,
            on: u.id == e.user_id,
            left_join: lt in LeaveType,
            on: lt.id == r.leave_type_id,
            where:
              e.company_id == ^company.id and
                e.status == "active" and
                r.status == "approved" and
                r.start_date <= ^date and
                r.end_date >= ^date,
            select: %{
              name: u.name,
              employee_code: e.employee_code,
              status: "absent",
              reason: fragment("COALESCE(?, ?)", r.reason, lt.name)
            }
          )
          |> Repo.all()

        # Merge: leaves take priority (more authoritative for "is this
        # person off today"). Dedupe by employee_code so we don't return
        # the same person twice if both rows exist.
        merged =
          (on_leave ++ absent_logs)
          |> Enum.uniq_by(fn row -> row.employee_code end)
          |> Enum.map(fn row ->
            %{
              employee_name: row.name || row.employee_code,
              status: row.status,
              reason: nil_if_blank(row.reason)
            }
          end)
          |> Enum.sort_by(& &1.employee_name)

        json(conn, %{date: Date.to_iso8601(date), absent: merged})

      {:error, msg} ->
        conn |> put_status(:bad_request) |> json(%{error: msg})
    end
  end

  @doc """
  GET /api/v1/vacations?from=YYYY-MM-DD&to=YYYY-MM-DD

  Returns company-wide holidays (from the `holidays` table) within the
  closed range [from, to]. Inclusive of both endpoints.
  """
  def vacations(%{assigns: %{tm_company: %Company{} = company}} = conn, params) do
    with {:ok, from_date} <- parse_date(params["from"]),
         {:ok, to_date} <- parse_date(params["to"]),
         :ok <- ensure_order(from_date, to_date) do
      Logger.info(
        "[TM-API] vacations company=#{company.slug} from=#{from_date} to=#{to_date} ip=#{client_ip(conn)}"
      )

      rows =
        from(h in Payroll.Attendance.Holiday,
          where:
            h.company_id == ^company.id and
              h.date >= ^from_date and
              h.date <= ^to_date,
          order_by: [asc: h.date],
          select: %{date: h.date, reason: h.name}
        )
        |> Repo.all()
        |> Enum.map(fn r -> %{date: Date.to_iso8601(r.date), reason: r.reason} end)

      json(conn, %{vacations: rows})
    else
      {:error, msg} -> conn |> put_status(:bad_request) |> json(%{error: msg})
    end
  end

  # ---- helpers ----

  defp parse_date(nil), do: {:error, "missing date param"}

  defp parse_date(str) when is_binary(str) do
    case Date.from_iso8601(str) do
      {:ok, d} -> {:ok, d}
      {:error, _} -> {:error, "invalid date #{inspect(str)} — use YYYY-MM-DD"}
    end
  end

  defp parse_date(_), do: {:error, "date param must be a string"}

  defp ensure_order(from, to) do
    if Date.compare(from, to) == :gt do
      {:error, "from must be on or before to"}
    else
      :ok
    end
  end

  defp nil_if_blank(nil), do: nil
  defp nil_if_blank(""), do: nil
  defp nil_if_blank(s) when is_binary(s), do: s
  defp nil_if_blank(other), do: other

  defp client_ip(conn) do
    case Plug.Conn.get_req_header(conn, "x-forwarded-for") do
      [val | _] -> val |> String.split(",") |> List.first() |> String.trim()
      _ -> conn.remote_ip |> :inet.ntoa() |> to_string()
    end
  end
end
