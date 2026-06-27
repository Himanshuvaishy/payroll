defmodule PayrollWeb.AttendanceController do
  use PayrollWeb, :controller
  require Logger
  import Ecto.Query, only: [from: 2]

  alias Payroll.{Attendance, HR, Notifications, Repo, Scope}

  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
  @max_selfie_bytes 2 * 1024 * 1024
  @public_path_prefix "/uploads"

  def status(%{assigns: %{scope: scope, current_user: user}} = conn, _params) do
    case HR.ensure_employee_for_user(scope, user) do
      {:ok, nil} ->
        # Owner — not on payroll, no attendance log
        json(conn, %{
          data: %{
            owner: true,
            active: nil,
            recent: []
          }
        })

      {:ok, emp} ->
        active = Attendance.active_log(emp.id)
        recent = Attendance.list_logs(scope, employee_id: emp.id, limit: 10)
        off_today = Attendance.off_day_status(emp.id)
        today = Date.utc_today()
        effective_shift = HR.shift_for_date(emp, today)

        # Kitchen team today? Pre-flagged in status so the client can
        # SHORT-CIRCUIT before asking for camera + location. Previously
        # we only learned this after a failed personal check-in attempt
        # (camera + selfie + GPS captured, upload + 403 back). Now the
        # /attendance page renders a clean "use restaurant phone" panel
        # immediately and never opens the camera at all.
        must_use_kiosk? = effective_shift in ["morning", "evening"]

        json(conn, %{
          data: %{
            active: active && render_log(active),
            recent: Enum.map(recent, &render_log/1),
            # `off_today` is nil on a normal working day, or a map like
            # `%{reason: "weekly_off", message: "..."}` on Sundays /
            # company holidays. Frontend uses this to disable Check-in
            # / Check-out buttons and show a banner.
            off_today: off_today,
            # Shift info for today — frontend renders a "Moved to
            # evening today" banner when shift_overridden_today is true,
            # so the employee knows when to actually come. Without this,
            # someone flipped from morning → evening had no idea the
            # change had happened (saw only their default shift label
            # everywhere).
            today_shift: %{
              shift: effective_shift,
              default_shift: emp.shift,
              overridden_today: effective_shift != emp.shift
            },
            must_use_kiosk: must_use_kiosk?,
            must_use_kiosk_message:
              if(must_use_kiosk?,
                do:
                  "Please mark your attendance on the shared restaurant phone — tap your name there. Kitchen team can't check in / check out from personal phones.",
                else: nil
              )
          }
        })

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  def check_in(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    case HR.ensure_employee_for_user(scope, user) do
      {:ok, nil} ->
        conn |> put_status(:forbidden) |> json(%{error: "owners_dont_check_in"})

      {:ok, emp} ->
        if kitchen_team_today?(emp) do
          # Policy (locked in 2026-06-02): kitchen team must tap on
          # the kitchen entrance phone, not their own. Keeps the
          # team-leader's eye-on-the-line check (they see who
          # actually walked in) and stops staff from marking
          # attendance from home / on the way. Tech, ops, HR, owner
          # still use their own phones. See payroll_kiosk_contract.md.
          conn
          |> put_status(:forbidden)
          |> json(%{
            error: "kitchen_must_use_kiosk",
            message:
              "Please use your restaurant phone to check in / check out. Kitchen team marks attendance on the shared restaurant phone — tap your name there."
          })
        else
          do_personal_check_in(conn, scope, emp, params)
        end

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  defp do_personal_check_in(conn, scope, emp, params) do
    with {:ok, attrs} <- attendance_attrs(params, emp.id, :in),
         {:ok, log} <- Attendance.check_in(emp.id, attrs) do
      # Three possible late-check-in outcomes for the client to handle:
      #
      #   needs_review = true   → status "pending", admin must act.
      #                           Show "we'll let you know" + admin
      #                           contacts.
      #
      #   auto_half_day = true  → 3+ hours late, status "half_day"
      #                           was AUTO-assigned by the backend.
      #                           No admin action. Show clear info
      #                           dialog so employee knows their day
      #                           was marked half.
      #
      #   neither → normal approved check-in, no dialog.
      auto_half_day? =
        log.review_status == "half_day" and
          is_binary(log.late_reason) and log.late_reason != ""

      needs_review? =
        log.review_status == "pending" and
          is_binary(log.late_reason) and log.late_reason != ""

      # Notify admins for BOTH cases — they want to know who came
      # very late even if no action is required. The notification
      # body distinguishes the two via the log's review_status.
      if needs_review? or auto_half_day? do
        spawn_notify_late_checkin(scope, emp, log)
      end

      conn
      |> put_status(:created)
      |> json(%{
        data: render_log(log),
        needs_review: needs_review?,
        auto_half_day: auto_half_day?,
        admins:
          if(needs_review? or auto_half_day?,
            do: list_admin_contacts(scope),
            else: nil
          )
      })
    else
      {:error, {:already_checked_in, log}} ->
        conn |> put_status(:conflict) |> json(%{error: "already_checked_in", data: render_log(log)})

      {:error, {:already_completed_today, log}} ->
        # Employee has already checked in AND out today. We don't
        # allow a second session — one row per employee per day.
        # Frontend hides the Check-in button when this state is
        # visible, so a request hitting this branch came from
        # someone bypassing the UI (curl, racing on a stale tab).
        conn
        |> put_status(:conflict)
        |> json(%{
          error: "already_completed_today",
          data: render_log(log),
          message:
            "You've already completed your work today. See you tomorrow!"
        })

      {:error, {:too_early, start_str}} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "too_early",
          message:
            "Attendance window not open yet. Your shift starts at #{format_time(start_str)} — please come back then."
        })

      {:error, {:window_closed, start_str, late_str}} ->
        # Employee didn't supply a reason yet; tell client to collect one.
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "window_closed",
          message:
            "Window was #{format_time(start_str)}–#{format_time(late_str)}. " <>
              "You can still mark attendance — please add a reason and your admin will review it."
        })

      {:error, :needs_reason} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "needs_reason",
          message: "Please add a reason — your admin will review your late check-in."
        })

      {:error, :weekly_off} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "weekly_off",
          message: "Today is your weekly off (Sunday) — no attendance to mark."
        })

      {:error, :company_holiday} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "company_holiday",
          message: "Today is a company holiday — no attendance to mark."
        })

      {:error, %{kind: :validation, message: msg}} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: msg})

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  # True iff the employee's EFFECTIVE shift today is kitchen
  # (morning or evening). Kitchen team is restricted to checking
  # in/out via the kiosk only; this predicate gates the personal
  # /attendance/check-in and /attendance/check-out endpoints.
  # Respects today's shift_overrides so an employee temporarily
  # moved to tech for one day can still use their own phone.
  defp kitchen_team_today?(emp) do
    effective = Payroll.HR.shift_for_date(emp, Date.utc_today())
    effective in ["morning", "evening"]
  end

  def check_out(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    case HR.ensure_employee_for_user(scope, user) do
      {:ok, nil} ->
        conn |> put_status(:forbidden) |> json(%{error: "owners_dont_check_in"})

      {:ok, emp} ->
        if kitchen_team_today?(emp) do
          # Same kitchen-must-use-kiosk policy as check_in/2 above.
          # Without this, kitchen staff could check IN at the kiosk
          # but then check OUT on their own phone from home, breaking
          # the audit trail (the team-leader expects to see them tap
          # out at the entrance on their way home).
          conn
          |> put_status(:forbidden)
          |> json(%{
            error: "kitchen_must_use_kiosk",
            message:
              "Please use your restaurant phone to check out. Kitchen team marks attendance on the shared restaurant phone — tap your name there."
          })
        else
          do_personal_check_out(conn, emp, params)
        end

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  defp do_personal_check_out(conn, emp, params) do
    # Forward an early_checkout_reason if the client supplied one
    # (mandatory when the employee is trying to check out before the
    # 8h minimum). Both `early_checkout_reason` and the legacy snake_
    # case `early_checkout` keys are accepted to soften client rollout.
    extra_attrs = early_checkout_attrs(params)

    with {:ok, attrs} <- attendance_attrs(params, emp.id, :out),
         {:ok, log} <- Attendance.check_out(emp.id, Map.merge(attrs, extra_attrs)) do
      json(conn, %{data: render_log(log)})
    else
      {:error, :not_checked_in} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "not_checked_in"})

      {:error, {:early_checkout_reason_required, %{hours_worked: hw, required_hours: rh}}} ->
        # Tell the client to collect a reason and re-submit. UI shows a
        # mandatory dialog "Why are you leaving early?" then re-fires
        # the same check-out with early_checkout_reason populated.
        # Message intentionally omits the required-hours threshold per
        # Himanshu 2026-06-08 — the employee only needs to know their
        # own hours-worked + that a reason is mandatory.
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "early_checkout_reason_required",
          hours_worked: Float.round(hw, 2),
          required_hours: rh,
          message:
            "You've worked #{:erlang.float_to_binary(hw, decimals: 1)} hours today. " <>
              "Please add a reason for leaving early — your manager will be notified."
        })

      {:error, :weekly_off} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "weekly_off",
          message: "Today is your weekly off (Sunday) — no attendance to mark."
        })

      {:error, :company_holiday} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "company_holiday",
          message: "Today is a company holiday — no attendance to mark."
        })

      {:error, %{kind: :validation, message: msg}} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: msg})

      {:error, cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
    end
  end

  # Pull the early_checkout_reason out of the incoming JSON / multipart
  # body. Accepts both camelCase and snake_case to match what the web
  # and mobile clients send. Nil-skips so we don't shove "" into the
  # attrs map (the changeset would then validate length against an
  # empty string and reject).
  defp early_checkout_attrs(params) do
    reason = params["early_checkout_reason"] || params["earlyCheckoutReason"]

    case reason do
      r when is_binary(r) and r != "" -> %{"early_checkout_reason" => r}
      _ -> %{}
    end
  end

  @doc """
  Team check-in — owner/admin uses ONE shared phone (logged in as
  themselves) to mark attendance for any employee in their company.
  The selfie + GPS captured comes from that phone in real time; each
  employee walks up, takes their selfie, marks attendance, hands the
  phone back. Used in kitchens where not every employee has their
  own smartphone.

  Body (multipart):
    employee_id  — required, must belong to admin's company
    selfie       — image file (camera capture)
    latitude     — required
    longitude    — required
    accuracy     — optional
    late_reason  — optional, only relevant on check-in

  Same downstream cascade as the per-user check-in: late stamp,
  auto-shift detection, auto-checkout cron eligibility, snapshot SMS,
  dashboard. Just a different entry point.

  POST /api/v1/admin/attendance/check-in
  """
  def admin_check_in(%{assigns: %{scope: scope}} = conn, params) do
    if not can_team_checkin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_or_kiosk_only"})
    else
      do_admin_attendance(conn, scope, params, :in)
    end
  end

  @doc """
  Team check-out — companion to admin_check_in/2.
  POST /api/v1/admin/attendance/check-out
  """
  def admin_check_out(%{assigns: %{scope: scope}} = conn, params) do
    if not can_team_checkin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_or_kiosk_only"})
    else
      do_admin_attendance(conn, scope, params, :out)
    end
  end

  # Either an admin/owner user, OR a kiosk-mode device user (dedicated
  # phone left at an entrance). Kiosk-mode users are not regular admins
  # — they only get permission to call THIS specific endpoint pair.
  # Every other admin route still gates on Scope.admin?/1 alone.
  defp can_team_checkin?(scope) do
    Scope.admin?(scope) or (scope.user && Map.get(scope.user, :kiosk_mode) == true)
  end

  defp do_admin_attendance(conn, scope, params, kind) do
    company_id = Scope.company_id(scope)
    target_id = parse_int(params["employee_id"])

    cond do
      is_nil(target_id) ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "employee_id is required"})

      not employee_in_company?(target_id, company_id) ->
        conn |> put_status(:forbidden) |> json(%{error: "employee_not_in_your_company"})

      true ->
        with {:ok, attrs} <- attendance_attrs(params, target_id, kind) do
          # Append an audit note so admin can tell shared-phone marked
          # rows apart from individual-app marked rows. Doesn't change
          # any downstream behaviour.
          attrs =
            Map.update(attrs, "note", "[marked via team check-in]", fn existing ->
              "[marked via team check-in]" <>
                if(is_binary(existing) and existing != "", do: " " <> existing, else: "")
            end)

          # Kitchen kiosk-mode device users are NOT real admins. They're
          # the shared phone left at the entrance where each kitchen
          # employee taps to mark THEIR OWN attendance. So when an
          # employee tries to check themselves out via the kiosk before
          # the 8h minimum, the gate must still trip and the reason
          # dialog must show. Only true admin/owner roles bypass the
          # gate (they're exercising override authority on a different
          # employee's behalf).
          is_real_admin? =
            Scope.admin?(scope) and not (scope.user && Map.get(scope.user, :kiosk_mode) == true)

          result =
            case kind do
              :in ->
                Payroll.Attendance.check_in(target_id, attrs)

              :out ->
                # Forward an early_checkout_reason if the kiosk/client
                # supplied one, so the re-submit after the reason prompt
                # actually clears the 8h gate (mirrors do_personal_check_out/3).
                Payroll.Attendance.check_out(
                  target_id,
                  attrs
                  |> Map.put("enforce_early_checkout_gate", not is_real_admin?)
                  |> Map.merge(early_checkout_attrs(params))
                )
            end

          case result do
            {:ok, log} ->
              # Fire the same late-check-in admin notification as the
              # per-user app does. Without this, kiosk/team-checkin
              # late marks would land in /admin/attendance silently
              # — admin wouldn't get the bell-icon ping. See
              # spawn_notify_late_checkin/3 below.
              if kind == :in do
                auto_half_day? =
                  log.review_status == "half_day" and
                    is_binary(log.late_reason) and log.late_reason != ""

                needs_review? =
                  log.review_status == "pending" and
                    is_binary(log.late_reason) and log.late_reason != ""

                if needs_review? or auto_half_day? do
                  emp = Repo.get(Payroll.HR.Employee, target_id)
                  if emp, do: spawn_notify_late_checkin(scope, emp, log)
                end
              end

              conn |> put_status(:created) |> json(%{data: render_log(log)})

            {:error, {:already_checked_in, _}} ->
              conn |> put_status(:conflict) |> json(%{error: "already_checked_in"})

            {:error, {:already_completed_today, _}} ->
              conn |> put_status(:conflict) |> json(%{error: "already_completed_today"})

            {:error, :not_checked_in} ->
              conn |> put_status(:conflict) |> json(%{error: "not_checked_in"})

            {:error, {:early_checkout_reason_required, %{hours_worked: hw, required_hours: rh}}} ->
              # Kiosk/admin early-checkout gate tripped (employee tapped out
              # before the 8h minimum). Mirror do_personal_check_out/3 so the
              # client gets a recognizable key + re-submits with a reason —
              # instead of the raw inspect(other) tuple that used to leak.
              conn
              |> put_status(:unprocessable_entity)
              |> json(%{
                error: "early_checkout_reason_required",
                hours_worked: Float.round(hw, 2),
                required_hours: rh,
                message:
                  "You've worked #{:erlang.float_to_binary(hw, decimals: 1)} hours today. " <>
                    "Please add a reason for leaving early — your manager will be notified."
              })

            {:error, :weekly_off} ->
              conn |> put_status(:unprocessable_entity) |> json(%{error: "weekly_off"})

            {:error, :company_holiday} ->
              conn |> put_status(:unprocessable_entity) |> json(%{error: "company_holiday"})

            {:error, reason} when is_atom(reason) ->
              conn |> put_status(:unprocessable_entity) |> json(%{error: Atom.to_string(reason)})

            {:error, %{kind: :validation, message: msg}} ->
              conn |> put_status(:unprocessable_entity) |> json(%{error: msg})

            {:error, %Ecto.Changeset{} = cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})

            {:error, other} ->
              conn |> put_status(:unprocessable_entity) |> json(%{error: inspect(other)})
          end
        else
          {:error, %{kind: :validation, message: msg}} ->
            conn |> put_status(:unprocessable_entity) |> json(%{error: msg})
        end
    end
  end

  defp employee_in_company?(employee_id, company_id) do
    Repo.exists?(
      from(e in Payroll.HR.Employee,
        where: e.id == ^employee_id and e.company_id == ^company_id
      )
    )
  end

  @doc """
  Read-only "daily roll call" — list all employees with their attendance
  status for a given date. Viewable by owner/admin/hr (HR gets read
  access after the 2026-05-26 ask for Om to see attendance team-wide);
  the Present/Half/Absent action buttons in the UI are still
  admin-only (see :mark_daily below).
  GET /api/v1/admin/attendance/roll-call?date=2026-05-07
  """
  def roll_call(%{assigns: %{scope: scope}} = conn, params) do
    # Kiosk devices also read the roll-call so they can show today's
    # check-in status per employee on the picker (so a fresh employee
    # sees only "Check In" and an already-checked-in one sees only
    # "Check Out"). Same kiosk_mode flag as /employees + the team
    # check-in endpoints. See PayrollWeb.AttendanceController.can_team_checkin?/1.
    can_view = Scope.viewer?(scope) or (scope.user && Map.get(scope.user, :kiosk_mode) == true)

    if not can_view do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      date =
        case params["date"] do
          d when is_binary(d) and d != "" ->
            case Date.from_iso8601(d) do
              {:ok, parsed} -> parsed
              _ -> Date.utc_today()
            end

          _ ->
            Date.utc_today()
        end

      json(conn, %{data: %{date: date, entries: Attendance.daily_roll_call(scope, date)}})
    end
  end

  @doc """
  Admin-only attendance export — CSV download covering a date range.
  Default range is the current calendar month; the admin can pass
  ?from=YYYY-MM-DD&to=YYYY-MM-DD for any other window (last week, last
  month, year-to-date, etc.). Rows are sorted by date then employee code.

  GET /api/v1/admin/attendance/export.csv?from=2026-04-01&to=2026-04-30
  """
  def export_csv(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      today = Date.utc_today()
      default_from = %{today | day: 1}
      default_to = %{today | day: :calendar.last_day_of_the_month(today.year, today.month)}

      from = parse_date(params["from"]) || default_from
      to = parse_date(params["to"]) || default_to

      rows = Attendance.attendance_export(scope, from, to)

      # Friendly headers that Excel-mortals can scan at a glance.
      header =
        [
          "Date",
          "Employee Code",
          "Name",
          "Team",
          "Status",
          "Check-in Time",
          "Check-out Time",
          "Hours Worked",
          "Minutes Late",
          "Reason"
        ]
        |> Enum.join(",")

      body =
        rows
        |> Enum.map(&row_to_csv/1)
        |> Enum.join("\n")

      # Prepend UTF-8 BOM so Excel opens the file with correct encoding
      # (₹ symbol and accented characters render right).
      csv = "﻿" <> header <> "\n" <> body <> "\n"

      filename =
        "attendance-#{Date.to_iso8601(from)}-to-#{Date.to_iso8601(to)}.csv"

      conn
      |> put_resp_content_type("text/csv; charset=utf-8")
      |> put_resp_header("content-disposition", "attachment; filename=\"#{filename}\"")
      |> send_resp(200, csv)
    end
  end

  @doc """
  Admin-only summary export — one row per employee with monthly
  aggregates (days worked, leaves, late marks, attendance %).
  Default range: current month. Pass ?from=&to= to override.

  GET /api/v1/admin/attendance/summary.csv?from=2026-04-01&to=2026-04-30
  """
  def summary_csv(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      today = Date.utc_today()
      default_from = %{today | day: 1}
      default_to = %{today | day: :calendar.last_day_of_the_month(today.year, today.month)}

      from = parse_date(params["from"]) || default_from
      to = parse_date(params["to"]) || default_to

      rows = Attendance.attendance_summary_per_employee(scope, from, to)

      header =
        [
          "Employee Code",
          "DOJ",
          "Working Duration",
          "Name",
          "Team",
          "Days Worked",
          "Half Days",
          "Absent",
          "Approved Leaves",
          "Pending Leaves",
          "Late Marks",
          "Total Hours",
          "Avg Check-in",
          "Working Days",
          "Attendance %",
          "Net %",
          "Total Leaves",
          "Total Absent",
          "Total L + A"
        ]
        |> Enum.join(",")

      body =
        rows
        |> Enum.map(&summary_row_to_csv/1)
        |> Enum.join("\n")

      # Footer with the period range so the reader knows what window
      # they're looking at without checking the filename.
      footer =
        "\n\nPeriod:,#{format_date(Date.to_iso8601(from))} to #{format_date(Date.to_iso8601(to))}\n"

      csv = "﻿" <> header <> "\n" <> body <> footer

      filename =
        "attendance-summary-#{Date.to_iso8601(from)}-to-#{Date.to_iso8601(to)}.csv"

      conn
      |> put_resp_content_type("text/csv; charset=utf-8")
      |> put_resp_header("content-disposition", "attachment; filename=\"#{filename}\"")
      |> send_resp(200, csv)
    end
  end

  defp summary_row_to_csv(r) do
    [
      r.employee_code,
      # DOJ as an Excel TEXT cell (="..") so Excel doesn't auto-parse it as a
      # date and show "########" in a narrow column. Per Himanshu 2026-06-26.
      (r.date_of_joining &&
         csv_escape("=\"" <> Calendar.strftime(r.date_of_joining, "%d-%b-%Y") <> "\"")) || "",
      csv_escape(r.working_duration || ""),
      csv_escape(r.name || ""),
      shift_label(r.shift),
      r.worked_effective,
      r.half_days,
      r.absences,
      r.approved_leaves,
      r.pending_leaves,
      r.late_marks,
      r.total_hours,
      r.avg_check_in_ist || "",
      r.working_days,
      r.attendance_pct,
      r.net_pct,
      r.total_leaves,
      r.total_absent,
      r.leave_plus_absent
    ]
    |> Enum.map(&to_string/1)
    |> Enum.join(",")
  end

  @doc """
  Admin-only printable HTML report. Browser print → "Save as PDF" gives
  the manager a clean, well-formatted PDF without needing a server-side
  PDF library. Two flavours via ?type=summary | type=detail.

  GET /admin/attendance/report.html?type=summary&from=2026-04-01&to=2026-04-30
  """
  def report_html(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      today = Date.utc_today()
      default_from = %{today | day: 1}
      default_to = %{today | day: :calendar.last_day_of_the_month(today.year, today.month)}

      from = parse_date(params["from"]) || default_from
      to = parse_date(params["to"]) || default_to
      type = if params["type"] == "detail", do: "detail", else: "summary"

      company_name = (scope.company && scope.company.name) || ""

      html =
        case type do
          "summary" ->
            rows = Attendance.attendance_summary_per_employee(scope, from, to)
            render_summary_html(company_name, from, to, rows)

          "detail" ->
            rows = Attendance.attendance_export(scope, from, to)
            # The detail PDF also gets the summary table at the top
            # so admins doing payroll can see the per-employee roll-
            # up AND the day-by-day breakdown in a single document —
            # matches the way Divya was using two sheets side-by-side.
            summary_rows = Attendance.attendance_summary_per_employee(scope, from, to)
            render_detail_html(company_name, from, to, rows, summary_rows)
        end

      conn
      |> put_resp_content_type("text/html; charset=utf-8")
      |> send_resp(200, html)
    end
  end

  # JSON twin of report_html (summary flavor) — drives the in-app
  # (React) attendance preview where owner/admin/HR review the summary
  # and edit the underlying day records inline. Per Himanshu 2026-06-25.
  def report_json(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      today = Date.utc_today()
      default_from = %{today | day: 1}
      default_to = %{today | day: :calendar.last_day_of_the_month(today.year, today.month)}
      from = parse_date(params["from"]) || default_from
      to = parse_date(params["to"]) || default_to

      summary = Attendance.attendance_summary_per_employee(scope, from, to)

      json(conn, %{
        data: %{
          company: (scope.company && scope.company.name) || "",
          from: Date.to_iso8601(from),
          to: Date.to_iso8601(to),
          summary: summary
        }
      })
    end
  end

  defp render_summary_html(company_name, from, to, rows) do
    period = "#{format_date(Date.to_iso8601(from))} → #{format_date(Date.to_iso8601(to))}"

    body_rows = render_summary_rows(rows)

    """
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <title>Attendance Summary — #{escape_html(company_name)} — #{period}</title>
      #{print_styles()}
    </head>
    <body>
      #{actions_toolbar("attendance-summary-#{Date.to_iso8601(from)}-to-#{Date.to_iso8601(to)}")}
      <div class="page" id="amigo-pdf-page">
        <header>
          <div class="brand">
            <div class="brand-mark">₹</div>
            <div>
              <h1>#{escape_html(company_name)}</h1>
              <div class="muted">Attendance Summary by Employee</div>
            </div>
          </div>
          <div class="period">
            <div class="muted">Period</div>
            <div class="period-dates">#{period}</div>
          </div>
        </header>

        <div class="table-wrap">
          <table class="data summary">
            <thead>
              <tr>
                <th>Code</th>
                <th>DOJ</th>
                <th>Working Duration</th>
                <th>Name</th>
                <th>Team</th>
                <th>Worked</th>
                <th>Half</th>
                <th>Absent</th>
                <th>Leaves</th>
                <th>Pending</th>
                <th>Late</th>
                <th>Hours</th>
                <th>Avg In</th>
                <th>WD</th>
                <th>Att %</th>
                <th>Net %</th>
                <th>Total Leaves</th>
                <th>Total Absent</th>
                <th>Total L + A</th>
                <th>Remark</th>
              </tr>
            </thead>
            <tbody>
              #{body_rows}
            </tbody>
          </table>
        </div>

        <footer>
          <span class="muted">Generated #{Date.to_iso8601(Date.utc_today())} · Amigo Payroll</span>
        </footer>
      </div>

      <!--
        Auto-print removed 2026-05-26; client-side jsPDF download
        added 2026-06-04. The "Download PDF" button at the top of
        the page bypasses Chrome's print dialog entirely (it was
        defaulting to Portrait and rotating the landscape table
        sideways inside an A4 portrait PDF). html2canvas snapshots
        the .amigo-pdf-page container at 2x scale; jsPDF tiles it
        across landscape-A4 pages with no orientation guesswork.
      -->
    </body>
    </html>
    """
  end

  defp render_detail_html(company_name, from, to, rows, summary_rows) do
    period = "#{format_date(Date.to_iso8601(from))} → #{format_date(Date.to_iso8601(to))}"

    summary_section = render_summary_block(summary_rows)

    # Group day rows by employee so the detail PDF reads as a series
    # of per-person sections (Anubhav's days, Arbaz's days, …) rather
    # than a flat list mixing everyone together by date. Each section
    # has its own header banner with name + code + team, followed by
    # the day-by-day table for just that person. Per Himanshu — "all
    # employee details come one by one" was the request.
    employee_sections =
      rows
      |> Enum.group_by(fn r -> {r.employee_code, r.name, r.shift} end)
      |> Enum.sort_by(fn {{_code, name, _shift}, _days} ->
        String.downcase(name || "")
      end)
      |> Enum.map(fn {{code, name, shift}, days} ->
        sorted_days = Enum.sort_by(days, & &1.date)
        render_employee_section(code, name, shift, sorted_days)
      end)
      |> Enum.join("")

    """
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <title>Attendance Detail — #{escape_html(company_name)} — #{period}</title>
      #{print_styles()}
    </head>
    <body>
      #{actions_toolbar("attendance-detail-#{Date.to_iso8601(from)}-to-#{Date.to_iso8601(to)}")}
      <div class="page" id="amigo-pdf-page">
        <header>
          <div class="brand">
            <div class="brand-mark">₹</div>
            <div>
              <h1>#{escape_html(company_name)}</h1>
              <div class="muted">Daily Attendance Detail</div>
            </div>
          </div>
          <div class="period">
            <div class="muted">Period</div>
            <div class="period-dates">#{period}</div>
          </div>
        </header>

        #{summary_section}

        <section class="detail-block">
          <h2 class="block-title">Daily Attendance — per employee</h2>
          #{employee_sections}
        </section>

        <footer>
          <span class="muted">Generated #{Date.to_iso8601(Date.utc_today())} · Amigo Payroll</span>
        </footer>
      </div>

      <!--
        Auto-print removed 2026-05-26 (matches summary view) — the
        client-fired window.print() was opening the print modal too
        fast and the parent Next.js tab appeared to freeze. The
        prominent "Save as PDF" button at the top of the page is the
        replacement.
      -->
      <script>
        void 0;
      </script>
    </body>
    </html>
    """
  end

  defp print_styles do
    """
    <style>
      * { box-sizing: border-box; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        color: #1e293b;
        background: #f8fafc;
        margin: 0;
        padding: 20px;
        font-size: 12px;
      }
      .page {
        max-width: 1100px;
        margin: 0 auto;
        background: white;
        padding: 32px 36px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.06);
        border-radius: 12px;
      }
      header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        padding-bottom: 16px;
        margin-bottom: 20px;
        border-bottom: 2px solid #e2e8f0;
      }
      .brand { display: flex; align-items: center; gap: 12px; }
      .brand-mark {
        width: 44px; height: 44px;
        background: #4f46e5; color: white;
        border-radius: 10px;
        display: flex; align-items: center; justify-content: center;
        font-weight: 700; font-size: 22px;
      }
      h1 { margin: 0; font-size: 20px; color: #0f172a; }
      .muted { color: #64748b; font-size: 11px; }
      .period { text-align: right; }
      .period-dates { font-weight: 600; font-size: 14px; color: #0f172a; }

      table.data {
        width: 100%;
        border-collapse: collapse;
        font-size: 10px;
        /* table-layout: auto lets columns size to their longest cell,
           and white-space: nowrap below prevents the dreaded
           character-per-line wrapping when many narrow columns are
           crammed into a single page (which made the PDF look like
           every cell had rotated text). */
        table-layout: auto;
      }
      table.data th, table.data td {
        padding: 4px 5px;
        text-align: left;
        border-bottom: 1px solid #e2e8f0;
        white-space: nowrap;
        vertical-align: middle;
      }
      table.data thead th {
        background: #f1f5f9;
        font-weight: 600;
        color: #475569;
        text-transform: uppercase;
        font-size: 9px;
        letter-spacing: 0.3px;
        border-bottom: 2px solid #cbd5e1;
        white-space: nowrap;
      }
      /* Summary table has 17 columns — set narrow column widths
         explicitly so the whole row fits inside landscape-A4 without
         any horizontal scroll. Name column gets the most breathing
         room because it varies in length. */
      table.summary th, table.summary td { font-size: 9.5px; padding: 4px 4px; }
      table.summary col.col-name { min-width: 110px; }
      table.summary col.col-team { min-width: 70px; }
      table.summary col.col-dur  { min-width: 100px; }
      table.summary col.col-remark { width: 80px; }
      table.data tbody tr:nth-child(even) { background: #f8fafc; }
      .num { text-align: right; font-variant-numeric: tabular-nums; }
      .mono { font-family: "JetBrains Mono", monospace; font-size: 10px; }
      .small { font-size: 10px; color: #475569; }
      /* Empty 'Remark' column on the summary — admin writes notes
         on the printed PDF by hand or in the Save-As PDF preview. */
      table.data td.remark { min-width: 140px; }
      /* Section titles used when the summary + detail tables both
         live in the same PDF (download-attendance detail flavour). */
      .block-title {
        font-size: 13px;
        font-weight: 700;
        color: #1e293b;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        margin: 18px 0 8px;
        padding-bottom: 6px;
        border-bottom: 1.5px solid #cbd5e1;
      }
      .summary-block, .detail-block { margin-bottom: 18px; }
      /* Per-employee section on the detail PDF — banner + table.
         Visually distinct so the admin's eye lands on the next
         person's record at every page-break-friendly boundary. */
      .employee-section { margin-bottom: 14px; }
      .employee-header {
        display: flex;
        align-items: baseline;
        gap: 10px;
        padding: 6px 8px;
        margin-bottom: 4px;
        background: #eef2ff;
        border-left: 3px solid #6366f1;
        border-radius: 4px;
      }
      .employee-name {
        font-size: 13px;
        font-weight: 700;
        color: #1e1b4b;
      }
      .employee-meta {
        font-size: 10px;
        color: #475569;
      }
      @media print {
        .detail-block { page-break-before: always; }
        /* Keep each employee section together if it fits on a page;
           avoids splitting one person's table across two pages mid-
           name when there's room to keep it whole. */
        .employee-section { page-break-inside: avoid; }
      }

      .good { color: #047857; font-weight: 600; }
      .ok   { color: #b45309; font-weight: 600; }
      .bad  { color: #be123c; font-weight: 600; }
      .info { color: #6d28d9; font-weight: 600; }

      .status-good { color: #047857; }
      .status-ok   { color: #b45309; }
      .status-bad  { color: #be123c; }
      .status-info { color: #6d28d9; }
      .status-muted{ color: #94a3b8; }
      /* Weekly off + holiday — slate-blue italic so the row reads as
         "non-working day" instead of a missed clock-in. Himanshu
         2026-06-09 — Sundays were showing as No Record. */
      .status-off  { color: #64748b; font-style: italic; }

      footer {
        margin-top: 20px;
        padding-top: 12px;
        border-top: 1px solid #e2e8f0;
        text-align: center;
      }

      .actions {
        position: sticky;
        top: 0;
        background: #f8fafc;
        padding: 10px 0;
        margin: -20px -20px 20px -20px;
        text-align: center;
        z-index: 10;
        border-bottom: 1px solid #e2e8f0;
      }
      .actions button {
        padding: 8px 16px;
        background: #4f46e5;
        color: white;
        border: 0;
        border-radius: 8px;
        font-weight: 600;
        font-size: 13px;
        cursor: pointer;
        margin: 0 4px;
      }
      .actions button:hover { background: #4338ca; }
      .actions button:disabled { opacity: 0.6; cursor: not-allowed; }
      /* Secondary buttons (browser-print fallback, close) sit alongside
         the primary "Download PDF" — visually dimmer so the eye lands
         on the recommended action first. */
      .actions button.secondary { background: #475569; }
      .actions button.secondary:hover { background: #334155; }
      .actions .status-text {
        display: inline-block;
        margin-left: 12px;
        font-size: 12px;
        font-weight: 600;
        color: #047857;
        vertical-align: middle;
      }

      .print-hint {
        margin-top: 8px;
        font-size: 11px;
        color: #475569;
        max-width: 520px;
        margin-left: auto;
        margin-right: auto;
        line-height: 1.4;
      }
      .print-hint strong { color: #0f172a; }

      /* Horizontal scroll on screen so the on-screen view never
         squishes the table (which is what produced the
         character-per-line "rotated" look in earlier PDFs when the
         user hit print without switching to landscape). In print
         the wrapper is unwrapped via @media print below. */
      .table-wrap {
        width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
      }

      @media print {
        body { background: white; padding: 0; font-size: 9px; }
        .page { box-shadow: none; border-radius: 0; max-width: none; padding: 8px 10px; }
        .no-print { display: none !important; }
        .table-wrap { overflow-x: visible; }
        /* Shrink table chrome further in print to claw back horizontal
           room — 13 columns is a lot to fit on a single A4 sheet, even
           in landscape. */
        table.data { font-size: 9px; }
        table.data th, table.data td { padding: 3px 5px; }
        table.data thead th { font-size: 8px; letter-spacing: 0.3px; }
        .mono { font-size: 9px; }
        header { padding-bottom: 8px; margin-bottom: 10px; }
        h1 { font-size: 14px; }
        .brand-mark { width: 28px; height: 28px; font-size: 16px; border-radius: 6px; }
        footer { margin-top: 8px; padding-top: 6px; font-size: 8px; }
        /* size: A4 landscape forces the PDF page orientation regardless
           of the user's print-dialog default. The browser still shows a
           Portrait/Landscape toggle in the print preview, but the page
           dimensions reported to the layout engine come from this
           directive, so the table fits and no character-wrapping
           happens. */
        @page { margin: 0.35in; size: A4 landscape; }
      }
    </style>
    """
  end

  defp escape_html(nil), do: ""

  defp escape_html(s) when is_binary(s) do
    s
    |> String.replace("&", "&amp;")
    |> String.replace("<", "&lt;")
    |> String.replace(">", "&gt;")
    |> String.replace("\"", "&quot;")
  end

  defp escape_html(s), do: to_string(s)

  defp parse_date(d) when is_binary(d) and d != "" do
    case Date.from_iso8601(d) do
      {:ok, parsed} -> parsed
      _ -> nil
    end
  end

  defp parse_date(_), do: nil

  defp row_to_csv(r) do
    [
      format_date(r.date),
      r.employee_code,
      csv_escape(r.name || ""),
      shift_label(r.shift),
      status_label(r.status),
      format_time_ist(r.check_in_at),
      format_time_ist(r.check_out_at),
      format_hours(r.hours),
      r.late_minutes || 0,
      csv_escape(r.reason || "")
    ]
    |> Enum.map(&to_string/1)
    |> Enum.join(",")
  end

  defp csv_escape(s) do
    if String.contains?(s, [",", "\"", "\n"]) do
      "\"" <> String.replace(s, "\"", "\"\"") <> "\""
    else
      s
    end
  end

  # Convert "2026-05-01" → "01-May-2026" — easy to scan in Excel without
  # the ######## column-too-narrow issue ISO dates trigger.
  defp format_date(iso) when is_binary(iso) do
    case Date.from_iso8601(iso) do
      {:ok, d} ->
        m = case d.month do
              1 -> "Jan"; 2 -> "Feb"; 3 -> "Mar"; 4 -> "Apr"
              5 -> "May"; 6 -> "Jun"; 7 -> "Jul"; 8 -> "Aug"
              9 -> "Sep"; 10 -> "Oct"; 11 -> "Nov"; 12 -> "Dec"
            end
        "#{String.pad_leading(Integer.to_string(d.day), 2, "0")}-#{m}-#{d.year}"

      _ ->
        iso
    end
  end

  defp format_date(_), do: ""

  # ISO datetime → "9:30 AM" (IST) — readable check-in/out times.
  defp format_time_ist(iso) when is_binary(iso) do
    case DateTime.from_iso8601(iso) do
      {:ok, utc_dt, _} ->
        ist = DateTime.add(utc_dt, 19_800, :second)
        h = ist.hour
        m = ist.minute
        {hh, ampm} =
          cond do
            h == 0 -> {12, "AM"}
            h < 12 -> {h, "AM"}
            h == 12 -> {12, "PM"}
            true -> {h - 12, "PM"}
          end

        "#{hh}:#{String.pad_leading(Integer.to_string(m), 2, "0")} #{ampm}"

      _ ->
        ""
    end
  end

  defp format_time_ist(_), do: ""

  defp format_hours(nil), do: ""
  defp format_hours(h), do: to_string(h)

  defp shift_label("morning"), do: "Kitchen AM"
  defp shift_label("evening"), do: "Kitchen PM"
  defp shift_label("tech"), do: "Tech"
  defp shift_label("ops"), do: "Ops"
  defp shift_label(s), do: s || ""

  # Render the body <tr>s for the summary table. Reused on:
  #   * The dedicated /admin/attendance/report.html?type=summary PDF
  #   * The top of the detail PDF (so admin sees both layers in one
  #     printable document — matches the user's spreadsheet workflow)
  defp render_summary_rows(rows) do
    rows
    |> Enum.map(fn r ->
      att = r.attendance_pct
      att_num =
        case Float.parse(att || "") do
          {n, _} -> n
          :error -> 0.0
        end

      att_class =
        cond do
          att == "—" -> "muted"
          att_num >= 95.0 -> "good"
          att_num >= 80.0 -> "ok"
          true -> "bad"
        end

      doj_short =
        case r.date_of_joining do
          %Date{} = d -> format_doj_short(d)
          _ -> ""
        end

      # Worked = full + half × 0.5 (effective working days for payroll).
      # Previously this column showed just the full-day count and HR had
      # to mentally add half_days/2 every time. Himanshu 2026-06-09 —
      # "Anubhav should be 7.5". Show "8" when no halves, "8.5" when
      # there's a half-day in the mix.
      worked_effective =
        if Map.get(r, :half_days, 0) == 0 do
          "#{r.days_worked}"
        else
          :erlang.float_to_binary(r.days_worked + r.half_days * 0.5, decimals: 1)
        end

      # NET % cell — second view of attendance with the same threshold
      # palette as ATT% so the eye reads both columns the same way.
      net = Map.get(r, :net_pct, "—")

      net_num =
        case Float.parse(net || "") do
          {n, _} -> n
          :error -> 0.0
        end

      net_class =
        cond do
          net == "—" -> "muted"
          net_num >= 95.0 -> "good"
          net_num >= 80.0 -> "ok"
          true -> "bad"
        end

      # Resigned mid-month employees still appear (Nandani/Suraj worked
      # a day then quit). REMARK now reads "Resigned · last day 5 Jun"
      # so admin knows the actual last day they showed up — not just
      # that they're gone. Himanshu 2026-06-09.
      remark_html =
        if Map.get(r, :status) == "resigned" do
          tail =
            case Map.get(r, :last_worked) do
              %Date{} = d -> " · last day #{format_doj_short(d)}"
              _ -> ""
            end

          "<span class=\"bad\">Resigned#{tail}</span>"
        else
          ""
        end

      """
      <tr>
        <td class="mono">#{r.employee_code}</td>
        <td class="mono small">#{doj_short}</td>
        <td class="small">#{escape_html(r.working_duration || "")}</td>
        <td><strong>#{escape_html(r.name || "")}</strong></td>
        <td>#{shift_label(r.shift)}</td>
        <td class="num">#{worked_effective}</td>
        <td class="num">#{r.half_days}</td>
        <td class="num">#{r.absences}</td>
        <td class="num">#{r.approved_leaves}</td>
        <td class="num">#{r.pending_leaves}</td>
        <td class="num">#{r.late_marks}</td>
        <td class="num">#{r.total_hours}</td>
        <td>#{r.avg_check_in_ist || "—"}</td>
        <td class="num">#{r.working_days}</td>
        <td class="num #{att_class}">#{att}#{if att != "—", do: "%", else: ""}</td>
        <td class="num #{net_class}">#{net}#{if net != "—", do: "%", else: ""}</td>
        <td class="num">#{r.total_leaves}</td>
        <td class="num">#{r.total_absent}</td>
        <td class="num">#{r.leave_plus_absent}</td>
        <td class="remark">#{remark_html}</td>
      </tr>
      """
    end)
    |> Enum.join("")
  end

  # Wraps the summary table in its own labelled block — used at the
  # top of the detail PDF so the day-by-day rows below have context.
  defp render_summary_block([]), do: ""

  defp render_summary_block(rows) do
    """
    <section class="summary-block">
      <h2 class="block-title">Summary by Employee</h2>
      <div class="table-wrap">
        <table class="data summary">
          <thead>
            <tr>
              <th>Code</th>
              <th>DOJ</th>
              <th>Working Duration</th>
              <th>Name</th>
              <th>Team</th>
              <th>Worked</th>
              <th>Half</th>
              <th>Absent</th>
              <th>Leaves</th>
              <th>Pending</th>
              <th>Late</th>
              <th>Hours</th>
              <th>Avg In</th>
              <th>WD</th>
              <th>Att %</th>
              <th>Net %</th>
              <th>Total Leaves</th>
              <th>Total Absent</th>
                <th>Total L + A</th>
              <th>Remark</th>
            </tr>
          </thead>
          <tbody>#{render_summary_rows(rows)}</tbody>
        </table>
      </div>
    </section>
    """
  end

  # Toolbar at the top of every report HTML — used by both summary
  # and detail flavours. Instead of relying on the browser's print
  # dialog (which Chrome routinely renders in Portrait even though
  # @page says Landscape — producing the rotated-sideways PDF
  # Himanshu hit on 2026-06-04), we generate the PDF directly in
  # the browser via jsPDF + html2canvas. Same pipeline as the HR
  # template downloads — no print dialog, no orientation guesswork,
  # the PDF always comes out landscape A4 with the content scaled
  # to fit.
  #
  # The browser print path stays as a secondary option (some admins
  # like the live print preview) but it's no longer the default.
  defp actions_toolbar(filename_base) do
    """
    <div class="actions no-print">
      <button id="amigo-download-btn" onclick="amigoDownloadPdf()">
        ⬇ Download PDF
      </button>
      <button onclick="window.print()" class="secondary">
        🖨️ Browser print
      </button>
      <button onclick="window.close()" class="secondary">Close</button>
      <span id="amigo-download-status" class="status-text"></span>
    </div>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js"></script>
    <script>
      async function amigoDownloadPdf() {
        const btn = document.getElementById('amigo-download-btn');
        const status = document.getElementById('amigo-download-status');
        const page = document.getElementById('amigo-pdf-page');
        if (!page) return;
        btn.disabled = true;
        const original = btn.textContent;
        btn.textContent = '⏳ Generating PDF…';
        status.textContent = '';
        try {
          // 2x scale gives crisp text on Retina + reasonable file
          // size. Background forced white so dark-mode browser
          // themes don't leak into the snapshot.
          const canvas = await html2canvas(page, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            logging: false,
            windowWidth: page.scrollWidth,
            windowHeight: page.scrollHeight
          });
          const { jsPDF } = window.jspdf;
          // A4 landscape = 297mm x 210mm. Compute the matching
          // height from the canvas aspect so the page exactly fits
          // the content with no trailing whitespace at the bottom.
          const pdfWidthMm = 297;
          const pdfHeightMm = (canvas.height * pdfWidthMm) / canvas.width;
          // If the report is unusually tall (multi-page detail),
          // keep landscape A4 fixed and let jsPDF split into
          // multiple pages by tiling the canvas.
          const pageWMm = 297;
          const pageHMm = 210;
          const pdf = new jsPDF({
            unit: 'mm',
            format: [pageWMm, pageHMm],
            orientation: 'landscape',
            compress: true
          });
          // How many landscape A4 pages of content does this canvas
          // span? canvas.height is in CSS px after 2x scale → divide
          // by canvas.width to get aspect, then total mm height.
          const canvasMmHeight = (canvas.height * pdfWidthMm) / canvas.width;
          const pagesNeeded = Math.max(1, Math.ceil(canvasMmHeight / pageHMm));
          // Slice the canvas vertically — each slice fills one A4
          // landscape page.
          const sliceHeightPx = Math.floor(canvas.height / pagesNeeded);
          for (let i = 0; i < pagesNeeded; i++) {
            if (i > 0) pdf.addPage([pageWMm, pageHMm], 'landscape');
            const sliceCanvas = document.createElement('canvas');
            sliceCanvas.width = canvas.width;
            sliceCanvas.height = (i === pagesNeeded - 1)
              ? (canvas.height - sliceHeightPx * i)
              : sliceHeightPx;
            const ctx = sliceCanvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
            ctx.drawImage(
              canvas,
              0, sliceHeightPx * i, canvas.width, sliceCanvas.height,
              0, 0, canvas.width, sliceCanvas.height
            );
            const sliceMmHeight = (sliceCanvas.height * pdfWidthMm) / canvas.width;
            pdf.addImage(
              sliceCanvas.toDataURL('image/jpeg', 0.95),
              'JPEG',
              0, 0,
              pdfWidthMm, sliceMmHeight
            );
          }
          pdf.save('#{filename_base}.pdf');
          status.textContent = 'Saved ✓';
          setTimeout(() => { status.textContent = ''; }, 3000);
        } catch (err) {
          console.error(err);
          status.textContent = 'Download failed: ' + (err.message || err);
        } finally {
          btn.disabled = false;
          btn.textContent = original;
        }
      }
    </script>
    """
  end

  # One block per employee on the detail PDF: a banner row with name +
  # code + team, then the day-by-day rows for that person. Multiple
  # blocks stack vertically, alphabetically by name. Replaces the old
  # flat "every employee for day 1, every employee for day 2, …"
  # layout that made it hard to follow any one person's record.
  defp render_employee_section(code, name, shift, days) do
    body_rows =
      days
      |> Enum.map(fn r ->
        st = status_label(r.status)
        st_class =
          case r.status do
            "approved" -> "good"
            "half_day" -> "ok"
            "absent" -> "bad"
            "leave" -> "info"
            # weekly_off + holiday are non-working days — render in the
            # muted/info palette so they read as "no expectation to
            # work" rather than the bad "missed day" look. Per Himanshu
            # 2026-06-09 (June 7 was a Sunday — should look like off).
            "weekly_off" -> "off"
            "holiday" -> "off"
            _ -> "muted"
          end

        """
        <tr>
          <td>#{format_date(r.date)}</td>
          <td class="status-#{st_class}">#{st}</td>
          <td>#{format_time_ist(r.check_in_at)}</td>
          <td>#{format_time_ist(r.check_out_at)}</td>
          <td class="num">#{format_hours(r.hours)}</td>
          <td class="num">#{r.late_minutes || 0}</td>
          <td>#{escape_html(r.reason || "")}</td>
        </tr>
        """
      end)
      |> Enum.join("")

    """
    <div class="employee-section">
      <div class="employee-header">
        <span class="employee-name">#{escape_html(name || "")}</span>
        <span class="employee-meta">
          <span class="mono">#{code}</span> · #{shift_label(shift)}
        </span>
      </div>
      <div class="table-wrap">
        <table class="data detail">
          <thead>
            <tr>
              <th>Date</th>
              <th>Status</th>
              <th>Check-in</th>
              <th>Check-out</th>
              <th>Hours</th>
              <th>Late (min)</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>#{body_rows}</tbody>
        </table>
      </div>
    </div>
    """
  end

  # DD/MM/YY — matches the manual spreadsheet shorthand Divya uses
  # (e.g. "12/03/26"). Compact enough to fit the new column without
  # forcing the table wider. Two-digit year is acceptable here
  # because the report header already shows the full report period.
  defp format_doj_short(%Date{} = d) do
    yy = d.year |> rem(100) |> Integer.to_string() |> String.pad_leading(2, "0")
    mm = d.month |> Integer.to_string() |> String.pad_leading(2, "0")
    dd = d.day |> Integer.to_string() |> String.pad_leading(2, "0")
    "#{dd}/#{mm}/#{yy}"
  end

  defp status_label("approved"), do: "Present"
  defp status_label("half_day"), do: "Half Day"
  defp status_label("absent"), do: "Absent"
  defp status_label("pending"), do: "Pending Review"
  defp status_label("leave"), do: "On Leave"
  defp status_label("no_record"), do: "No Record"
  defp status_label("weekly_off"), do: "Weekly Off"
  defp status_label("holiday"), do: "Holiday"
  defp status_label(s), do: s || ""

  @doc """
  Admin-only "mark daily attendance" — bulk mark Present / Half / Absent.
  POST /api/v1/admin/attendance/mark
  Body: %{ "date" => "2026-05-07", "entries" => [%{"employee_id" => 1, "status" => "absent", "reason" => "Sick"}] }
  """
  # Owner/admin/HR delete of a WRONG attendance record (one employee, one
  # day) — e.g. tapped in under the wrong name on the shared phone. Clears
  # the attendance_log so the day is blank/re-markable. viewer? = owner/admin/hr.
  def delete_mark(%{assigns: %{scope: scope}} = conn, %{"employee_id" => eid, "date" => d}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      with emp_id when not is_nil(emp_id) <- parse_int(eid),
           {:ok, date} <- Date.from_iso8601(to_string(d)) do
        case Attendance.delete_attendance(scope, emp_id, date) do
          {:ok, count} -> json(conn, %{ok: true, deleted: count})
          {:error, :forbidden} -> conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
        end
      else
        _ -> conn |> put_status(:bad_request) |> json(%{error: "invalid_params"})
      end
    end
  end

  def delete_mark(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "employee_id and date required"})

  # Owner/admin/HR inline edit of a single attendance row's check-in /
  # check-out time from the Recent Attendance table on the employee
  # detail page. Scope.viewer? so HR (Om) can correct times too; the
  # company scope is enforced inside Attendance.update_attendance_log/3.
  # Per Himanshu 2026-06-25.
  def update_log(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      with log_id when not is_nil(log_id) <- parse_int(id) do
        attrs = Map.take(params, ["check_in_at", "check_out_at", "double_shift"])

        case Attendance.update_attendance_log(scope, log_id, attrs) do
          {:ok, _log} ->
            json(conn, %{ok: true})

          {:error, :not_found} ->
            conn |> put_status(:not_found) |> json(%{error: "not_found"})

          {:error, :forbidden} ->
            conn |> put_status(:forbidden) |> json(%{error: "forbidden"})

          {:error, %Ecto.Changeset{} = cs} ->
            msg =
              cs.errors
              |> Enum.map(fn {field, {m, _}} -> "#{field} #{m}" end)
              |> Enum.join("; ")

            conn
            |> put_status(:unprocessable_entity)
            |> json(%{error: if(msg == "", do: "invalid", else: msg)})
        end
      else
        _ -> conn |> put_status(:bad_request) |> json(%{error: "invalid_params"})
      end
    end
  end

  def update_log(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "id required"})

  def mark_daily(%{assigns: %{scope: scope, current_user: user}} = conn, %{"date" => d, "entries" => entries}) do
    # HR (Om) can mark daily attendance (Present/Half/Absent) like the owner.
    # viewer? = owner/admin/hr; this is attendance-only (no salary). Himanshu 2026-06-24.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      with {:ok, date} <- Date.from_iso8601(d) do
        marker = HR.get_employee_for_user(scope, user.id)
        marker_id = marker && marker.id

        results =
          Enum.map(entries, fn entry ->
            emp_id = parse_int(entry["employee_id"])
            status = entry["status"] |> to_string()
            reason = entry["reason"]

            cond do
              is_nil(emp_id) ->
                %{ok: false, error: "missing_id"}

              status not in ~w(present absent half_day) ->
                %{ok: false, error: "bad_status"}

              true ->
                case Attendance.mark_daily(scope, emp_id, date, status, reason, marker_id) do
                  {:ok, _} ->
                    # Tell the employee. In-app bell + WhatsApp/SMS
                    # so they never have to discover an admin decision
                    # by chance — Himanshu 2026-06-05 only noticed his
                    # admin-marked absent three hours after the fact.
                    # Spawned so a slow Twilio call doesn't hold up
                    # the bulk-mark response.
                    spawn_admin_mark_ping(scope, emp_id, date, status, reason)
                    %{ok: true, employee_id: emp_id, status: status}

                  {:error, reason} ->
                    %{ok: false, employee_id: emp_id, error: inspect(reason)}
                end
            end
          end)

        ok_count = Enum.count(results, & &1.ok)
        json(conn, %{ok: true, total: length(results), saved: ok_count, results: results})
      else
        _ ->
          conn |> put_status(:bad_request) |> json(%{error: "invalid_date"})
      end
    end
  end

  def mark_daily(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "date and entries required"})

  @doc """
  Emergency check-out — admin/owner stamps check_out_at on an
  employee's open log when the employee forgot to tap out
  themselves. Bypasses the personal-checkout guards (selfie / GPS /
  8h gate) since the admin is exercising override authority.

  POST /api/v1/admin/attendance/emergency-checkout
  Body:
    employee_id  — int, required
    date         — ISO date (YYYY-MM-DD), optional. Defaults to IST today.
    check_out_at — ISO datetime (UTC), optional. Defaults to now.
    reason       — free text, optional. Defaults to a generic note.

  Returns 200 with the updated log on success, 422 with a code on
  failure (`not_checked_in` / `already_checked_out`).

  Per Divya 2026-06-08 — Ravi finished his kitchen shift but
  forgot to tap out on the shared phone, so attendance reports
  showed him as "didn't check out" all evening. This gives the
  owner a one-tap fix.
  """
  def emergency_checkout(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    # HR can close a forgotten checkout too (same /admin/attendance page,
    # viewer?-gated, attendance-only). Himanshu 2026-06-24.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      emp_id = parse_int(params["employee_id"])

      cond do
        is_nil(emp_id) ->
          conn
          |> put_status(:bad_request)
          |> json(%{error: "employee_id required"})

        not employee_in_company?(emp_id, Scope.company_id(scope)) ->
          conn
          |> put_status(:forbidden)
          |> json(%{error: "employee_not_in_your_company"})

        true ->
          opts =
            [
              work_date: parse_date(params["date"]),
              check_out_at: parse_dt(params["check_out_at"]),
              reason: params["reason"],
              # Admin-supplied day_status decides how this row counts
              # for payroll: full / half / absent. Defaults to full
              # if missing (the most common case — employee worked,
              # just forgot to tap).
              day_status: params["day_status"]
            ]
            |> Enum.reject(fn {_, v} -> is_nil(v) end)

          case Attendance.emergency_checkout(emp_id, opts) do
            {:ok, log} ->
              # Same ping as the daily-mark path. In-app bell + SMS
              # so the employee learns their day was closed without
              # discovering it on the next pay run.
              spawn_admin_emergency_checkout_ping(scope, emp_id, log, user.id)
              json(conn, %{ok: true, data: render_log(log)})

            {:error, :not_checked_in} ->
              conn
              |> put_status(:unprocessable_entity)
              |> json(%{error: "not_checked_in",
                        message: "Employee hasn't checked in today — nothing to close."})

            {:error, :already_checked_out} ->
              conn
              |> put_status(:unprocessable_entity)
              |> json(%{error: "already_checked_out",
                        message: "Employee already has a check-out time recorded."})

            {:error, %Ecto.Changeset{} = cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
          end
      end
    end
  end

  defp parse_date(nil), do: nil

  defp parse_date(s) when is_binary(s) do
    case Date.from_iso8601(s) do
      {:ok, d} -> d
      _ -> nil
    end
  end

  defp parse_dt(nil), do: nil

  defp parse_dt(s) when is_binary(s) do
    case DateTime.from_iso8601(s) do
      {:ok, dt, _} -> DateTime.truncate(dt, :second)
      _ -> nil
    end
  end

  # Fire-and-forget notification to the employee. Mirrors
  # spawn_admin_mark_ping but for the emergency-checkout path so the
  # in-app bell + branded SMS land on the employee's phone right after
  # admin clicks the button.
  defp spawn_admin_emergency_checkout_ping(scope, employee_id, log, _admin_user_id) do
    Task.start(fn ->
      try do
        company_id = Scope.company_id(scope)
        emp = Repo.get(Payroll.HR.Employee, employee_id) |> Repo.preload(:user)

        if emp && emp.user && emp.user.id do
          name = emp.user.name || emp.employee_code || "you"
          time = format_ist_time_short(log.check_out_at)

          # review_status was set by Attendance.emergency_checkout/2
          # based on the admin's day_status pick: approved → full work
          # day, half_day → half, absent → void. Decode it back into
          # the short tag the employee notification uses.
          day_status =
            case log.review_status do
              "half_day" -> "half"
              "absent" -> "absent"
              _ -> "full"
            end

          Payroll.Notifications.admin_emergency_checkout(emp.user.id, company_id, %{
            employee_name: name,
            work_date: Date.to_string(log.work_date),
            checkout_time: time,
            reason: log.emergency_checkout_reason,
            day_status: day_status
          })
        end
      rescue
        _ -> :ok
      end
    end)
  end

  defp format_ist_time_short(%DateTime{} = utc) do
    ist = DateTime.add(utc, 19_800, :second)
    hour = ist.hour
    minute = ist.minute
    {h12, period} =
      cond do
        hour == 0 -> {12, "AM"}
        hour < 12 -> {hour, "AM"}
        hour == 12 -> {12, "PM"}
        true -> {hour - 12, "PM"}
      end

    "#{h12}:#{String.pad_leading(Integer.to_string(minute), 2, "0")} #{period}"
  end

  defp format_ist_time_short(_), do: "—"

  defp parse_int(n) when is_integer(n), do: n

  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      :error -> nil
    end
  end

  defp parse_int(_), do: nil

  def pending_reviews(%{assigns: %{scope: scope}} = conn, _params) do
    # Read-only — viewer? (owner/admin/hr) can see the pending late
    # check-in queue. Acting on rows (POST .../review) is still
    # admin? only via the `:review` action below.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      logs = Attendance.list_pending_reviews(scope)
      json(conn, %{data: Enum.map(logs, &render_pending_review/1)})
    end
  end

  def review(%{assigns: %{scope: scope, current_user: user}} = conn, %{
        "id" => id,
        "decision" => decision
      } = params) do
    cond do
      not Scope.admin?(scope) ->
        conn |> put_status(:forbidden) |> json(%{error: "admin_only"})

      decision not in ~w(approved half_day absent) ->
        conn
        |> put_status(:bad_request)
        |> json(%{error: "decision must be approved | half_day | absent"})

      true ->
        case Attendance.review_late_check_in(scope, id, decision, user.id, params["note"]) do
          {:ok, log} ->
            # In-app notification + WhatsApp/SMS — both channels at once
            # so the employee sees a bell update AND gets a push on the
            # number on file.
            _ =
              Payroll.Notifications.late_review_decided(
                log.employee && log.employee.user_id,
                Scope.company_id(scope),
                decision,
                %{
                  employee_name: log.employee && log.employee.user && log.employee.user.name,
                  work_date: log.work_date
                }
              )

            json(conn, %{data: render_pending_review(log)})

          {:error, :not_found} ->
            conn |> put_status(:not_found) |> json(%{error: "not_found"})

          {:error, :not_pending} ->
            conn
            |> put_status(:unprocessable_entity)
            |> json(%{error: "already_reviewed"})

          {:error, reason} ->
            conn |> put_status(:unprocessable_entity) |> json(%{error: inspect(reason)})
        end
    end
  end

  # Ping the employee whose day just got marked by admin via the
  # daily-grid bulk-mark. Spawned so the bulk-mark response isn't
  # gated on Twilio latency; failure here doesn't roll back the mark.
  defp spawn_admin_mark_ping(scope, employee_id, work_date, status, reason) do
    Task.start(fn ->
      case Payroll.Repo.get(Payroll.HR.Employee, employee_id) |> Payroll.Repo.preload(:user) do
        %Payroll.HR.Employee{user_id: uid, user: user} when is_integer(uid) ->
          Payroll.Notifications.admin_marked_attendance(
            uid,
            Payroll.Scope.company_id(scope),
            status,
            %{
              employee_name: user && user.name,
              work_date: work_date,
              reason: reason
            }
          )

        _ ->
          # Display-only employee (no login) — nothing to push.
          :ok
      end
    end)
  end

  defp notify_review_outcome(%{employee: %{user: %{phone: phone, name: name}}}, decision)
       when is_binary(phone) and phone != "" do
    msg =
      case decision do
        "approved" -> "Hi #{name}, your late check-in was approved by admin. Have a good day!"
        "half_day" -> "Hi #{name}, your late check-in was marked as half day by admin."
        "absent" -> "Hi #{name}, your late check-in was marked as absent by admin. Please follow up if needed."
      end

    Payroll.SMS.send(phone, msg)
  end

  defp notify_review_outcome(_, _), do: :ok

  defp render_pending_review(l) do
    %{
      id: l.id,
      employee_id: l.employee_id,
      employee_name: l.employee && l.employee.user && l.employee.user.name,
      employee_code: l.employee && l.employee.employee_code,
      # Surface the EFFECTIVE shift for this log's work_date — if an
      # admin had moved the employee morning → evening for that day,
      # the pending late check-in row should display "evening" so the
      # reviewer evaluates it against the right cutoff. Without this,
      # the queue showed default shift while the row was actually
      # generated against the override's window.
      shift:
        if(l.employee && l.work_date,
          do: Payroll.HR.shift_for_date(l.employee, l.work_date),
          else: l.employee && l.employee.shift
        ),
      check_in_at: l.check_in_at,
      work_date: l.work_date,
      late_reason: l.late_reason,
      review_status: l.review_status,
      review_note: l.review_note,
      reviewed_at: l.reviewed_at,
      selfie_url: l.check_in_selfie_path,
      latitude: l.check_in_latitude,
      longitude: l.check_in_longitude
    }
  end

  def admin_index(%{assigns: %{scope: scope}} = conn, params) do
    # Drives the "Recent attendance" table on /admin/employees/[id].
    # Loosened 2026-05-26 to Scope.viewer? so HR (Om) can see check-in/
    # check-out history per employee. Mutating endpoints (mark, review)
    # still gate on Scope.admin? so HR is strictly read-only.
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      opts = []
      opts = if params["employee_id"], do: Keyword.put(opts, :employee_id, params["employee_id"]), else: opts

      opts =
        case Date.from_iso8601(to_string(params["from"] || "")) do
          {:ok, d} -> Keyword.put(opts, :from, d)
          _ -> opts
        end

      opts =
        case Date.from_iso8601(to_string(params["to"] || "")) do
          {:ok, d} -> Keyword.put(opts, :to, d)
          _ -> opts
        end

      # A date range can span more than the default 30 rows.
      opts = if opts[:from] || opts[:to], do: Keyword.put(opts, :limit, 400), else: opts

      logs = Attendance.list_logs(scope, opts)
      json(conn, %{data: Enum.map(logs, &render_log/1)})
    end
  end

  # ----- private helpers -----

  defp attendance_attrs(params, employee_id, kind) do
    with {:ok, lat} <- parse_float(params["latitude"], "latitude"),
         {:ok, lng} <- parse_float(params["longitude"], "longitude"),
         {:ok, accuracy} <- parse_optional_float(params["accuracy"]),
         {:ok, selfie_path} <- save_selfie(params["selfie"], employee_id, kind) do
      base = %{"note" => params["note"]}

      attrs =
        case kind do
          :in ->
            Map.merge(base, %{
              "check_in_selfie_path" => selfie_path,
              "check_in_latitude" => lat,
              "check_in_longitude" => lng,
              "check_in_location_accuracy" => accuracy,
              "late_reason" => params["late_reason"]
            })

          :out ->
            Map.merge(base, %{
              "check_out_selfie_path" => selfie_path,
              "check_out_latitude" => lat,
              "check_out_longitude" => lng,
              "check_out_location_accuracy" => accuracy
            })
        end

      {:ok, attrs}
    end
  end

  defp parse_float(nil, name), do: {:error, %{kind: :validation, message: "#{name} is required — enable location to check in/out"}}
  defp parse_float("", name), do: parse_float(nil, name)

  defp parse_float(v, name) when is_binary(v) do
    case Float.parse(v) do
      {f, _} -> {:ok, f}
      :error -> {:error, %{kind: :validation, message: "#{name} is not a valid number"}}
    end
  end

  defp parse_float(v, _name) when is_float(v), do: {:ok, v}
  defp parse_float(v, _name) when is_integer(v), do: {:ok, v / 1.0}
  defp parse_float(_, name), do: {:error, %{kind: :validation, message: "#{name} is not a valid number"}}

  defp parse_optional_float(nil), do: {:ok, nil}
  defp parse_optional_float(""), do: {:ok, nil}
  defp parse_optional_float(v), do: parse_float(v, "accuracy")

  defp save_selfie(%Plug.Upload{path: tmp_path, content_type: ct}, employee_id, kind) do
    cond do
      not String.starts_with?(to_string(ct), "image/") ->
        {:error, %{kind: :validation, message: "selfie must be an image"}}

      File.stat!(tmp_path).size > @max_selfie_bytes ->
        {:error, %{kind: :validation, message: "selfie is too large (max 2 MB)"}}

      true ->
        ext = ext_for(ct)
        kind_str = if kind == :in, do: "in", else: "out"
        ts = DateTime.utc_now() |> DateTime.to_unix(:millisecond)
        rand = :crypto.strong_rand_bytes(6) |> Base.url_encode64(padding: false)
        rel = "selfies/#{employee_id}/#{ts}-#{kind_str}-#{rand}.#{ext}"
        put_selfie(rel, tmp_path, ct)
    end
  end

  defp save_selfie(_, _, _),
    do: {:error, %{kind: :validation, message: "selfie is required — enable camera to check in/out"}}

  # Selfie storage: DigitalOcean Spaces when SPACES_BUCKET is set
  # (prod), local disk under @uploads_root otherwise (dev/local).
  defp put_selfie(rel_key, tmp_path, content_type) do
    case Application.get_env(:payroll, :spaces) do
      %{bucket: bucket, public_base: public_base} when is_binary(bucket) ->
        body = File.read!(tmp_path)

        op =
          ExAws.S3.put_object(bucket, rel_key, body,
            acl: "public-read",
            content_type: content_type,
            cache_control: "public, max-age=31536000, immutable"
          )

        case ExAws.request(op) do
          {:ok, _} ->
            {:ok, "#{public_base}/#{rel_key}"}

          {:error, reason} ->
            {:error,
             %{kind: :upload, message: "failed to upload selfie", detail: inspect(reason)}}
        end

      _ ->
        full = Path.join(@uploads_root, rel_key)
        File.mkdir_p!(Path.dirname(full))
        File.cp!(tmp_path, full)
        {:ok, "#{@public_path_prefix}/#{rel_key}"}
    end
  end

  defp ext_for("image/jpeg"), do: "jpg"
  defp ext_for("image/png"), do: "png"
  defp ext_for("image/webp"), do: "webp"
  defp ext_for(_), do: "jpg"

  defp render_log(l) do
    %{
      id: l.id,
      double_shift: l.double_shift,
      check_in_at: l.check_in_at,
      check_out_at: l.check_out_at,
      work_date: l.work_date,
      note: l.note,
      late_reason: l.late_reason,
      review_status: l.review_status,
      review_note: l.review_note,
      check_in_selfie_url: l.check_in_selfie_path,
      check_in_latitude: l.check_in_latitude,
      check_in_longitude: l.check_in_longitude,
      check_in_location_accuracy: l.check_in_location_accuracy,
      check_out_selfie_url: l.check_out_selfie_path,
      check_out_latitude: l.check_out_latitude,
      check_out_longitude: l.check_out_longitude,
      check_out_location_accuracy: l.check_out_location_accuracy,
      # Surfaced so the UI can show "admin-marked · marked at 11:14 AM"
      # on rows without a selfie. inserted_at is the true moment the
      # admin clicked "Mark Present" — far more useful than the
      # synthetic 04:00 UTC placeholder we store in check_in_at for
      # those rows.
      inserted_at: l.inserted_at,
      hours:
        if(l.check_out_at,
          do: Float.round(DateTime.diff(l.check_out_at, l.check_in_at) / 3600.0, 2),
          else: nil
        ),
      # Surfaced so the attendance-history table can render
      # "Early: <reason>" alongside the check-out time + so the mobile
      # client can show a "you left early — reason logged" toast.
      early_checkout_reason: l.early_checkout_reason,
      early_checkout_hours:
        case l.early_checkout_hours do
          %Decimal{} = d -> Decimal.to_float(d)
          _ -> nil
        end,
      # Admin-supplied reason when the row was force-closed via the
      # /admin/attendance "🆘 Emergency checkout" button. Drives a
      # dedicated chip + tooltip on the attendance history table.
      emergency_checkout_reason: l.emergency_checkout_reason,
      employee:
        if(Ecto.assoc_loaded?(l.employee) and l.employee,
          do: %{id: l.employee.id, employee_code: l.employee.employee_code}
        )
    }
  end

  defp format_time(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m | _] ->
        with {hh, _} <- Integer.parse(h),
             {mm, _} <- Integer.parse(m) do
          {h12, period} =
            cond do
              hh == 0 -> {12, "AM"}
              hh < 12 -> {hh, "AM"}
              hh == 12 -> {12, "PM"}
              true -> {hh - 12, "PM"}
            end

          mm_str = if mm == 0, do: "", else: ":#{String.pad_leading(Integer.to_string(mm), 2, "0")}"
          "#{h12}#{mm_str} #{period}"
        else
          _ -> s
        end

      _ ->
        s
    end
  end

  defp format_time(s), do: to_string(s)

  defp list_admin_contacts(scope) do
    import Ecto.Query
    company_id = Scope.company_id(scope)

    # Late-check-in escalation contacts — the "ops team" that handles
    # attendance disputes. Per Divya:
    #   * MUST have a phone (email is useless for an urgent ping)
    #   * roles owner/admin/hr ONLY — outlet/kitchen managers
    #     (`manager` role) are NOT included. For Salad House this
    #     resolves to Divya (owner) + Om (HR); Shashank (owner, no
    #     phone) and the outlet managers Nandani/Vinod are excluded.
    #
    # Ordering: owner first, then admin, then hr, with name as
    # tie-breaker. Previously the query had no ORDER BY, so Postgres
    # returned rows in arbitrary order — Om kept appearing before Divya
    # on the late-checkin popup. Owner-first matches the escalation
    # mental model (call boss first).
    from(m in Payroll.Accounts.Membership,
      join: u in Payroll.Accounts.User,
      on: m.user_id == u.id,
      where:
        m.company_id == ^company_id and m.active == true and
          m.role in ["owner", "admin", "hr"] and
          not is_nil(u.phone) and u.phone != "",
      order_by: [
        asc:
          fragment(
            "CASE ? WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END",
            m.role
          ),
        asc: u.name
      ],
      select: %{name: u.name, phone: u.phone, role: m.role}
    )
    |> Repo.all()
    |> Enum.filter(fn a -> a.name && a.name != "" end)
  end

  defp spawn_notify_late_checkin(scope, emp, log) do
    company_id = Scope.company_id(scope)
    # Preload the user once so the background task doesn't hit DB again
    emp_with_user = Repo.preload(emp, :user)
    employee_name = emp_with_user.user && emp_with_user.user.name

    Task.start(fn ->
      try do
        Notifications.late_checkin_submitted(company_id, %{
          log_id: log.id,
          employee_id: emp.id,
          employee_name: employee_name,
          employee_code: emp.employee_code,
          work_date: log.work_date,
          late_reason: log.late_reason,
          check_in_at: log.check_in_at
        })
      rescue
        e ->
          Logger.error("[Late check-in notify] #{Exception.message(e)}")
      end
    end)
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
