defmodule Payroll.AutoCheckout do
  @moduledoc """
  End-of-shift safety net. For every open attendance_log whose
  shift `end_time + 3h` (IST, anchored to work_date) has passed,
  set `check_out_at` to `end_time` itself — giving the employee a
  clean 8-9 hour shift on the record — and stamp a system note so
  admin can see at a glance that it was auto-closed.

  Without this cron, a forgotten checkout means hours never get
  recorded for that day's payroll. The flow we want is:

    shift_end         employee is supposed to check out
    shift_end + 1h    forgot-checkout reminder pings them
    shift_end + 3h    manual checkout window closes; we auto-close

  Invoked every 15 minutes from systemd:
    payroll rpc 'Payroll.AutoCheckout.close_overdue()'
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Attendance.AttendanceLog
  alias Payroll.HR.Employee
  alias Payroll.Shifts
  require Logger

  @ist_offset_seconds 19_800
  @grace_minutes 3 * 60
  @default_shift_minutes 8 * 60

  def close_overdue() do
    # Excludes review_status="absent" — those are admin-mark synthetic
    # rows (created at 04:00 UTC by /attendance/mark-absent), never a
    # real session, so they should NOT receive an auto-close stamp.
    # Without this filter the cron stamped them as if they'd worked a
    # full shift, which confused payroll + cleared the absence marker.
    open_logs =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            e.status == "active" and al.review_status != "absent",
        preload: [employee: e]
      )
      |> Repo.all()

    closed_count =
      Enum.reduce(open_logs, 0, fn log, acc ->
        if overdue?(log) do
          do_close!(log)
          acc + 1
        else
          acc
        end
      end)

    Logger.info(
      "[AutoCheckout] checked #{length(open_logs)} open log(s) — closed #{closed_count}"
    )

    {:ok, closed_count}
  end

  defp overdue?(%AttendanceLog{check_in_at: nil}), do: false

  defp overdue?(%AttendanceLog{employee: emp} = log) do
    # Use the EFFECTIVE shift for the log's work_date — respects any
    # per-day override. Without this, an employee flipped from morning
    # → evening would get auto-closed at morning's 3 PM shift_end
    # even though they're working an evening session that ends at 12
    # AM. Same fix already applied in check_attendance_window/1 +
    # dashboard.ex.
    effective_shift =
      if emp && log.work_date,
        do: Payroll.HR.shift_for_date(emp, log.work_date),
        else: emp && emp.shift

    case Shifts.get_active_shift(emp && emp.company_id, effective_shift) do
      %Payroll.Shifts.Shift{end_time: end_time} when is_binary(end_time) and end_time != "" ->
        case end_time_to_utc(log.work_date, end_time) do
          {:ok, end_utc} ->
            grace_end = DateTime.add(end_utc, @grace_minutes * 60, :second)

            # Two conditions for overdue:
            #   1. now is past grace_end (normal forgot-checkout case)
            #   2. AND grace_end is after check_in_at — otherwise this
            #      log's check-in is FRESHER than the supposed shift
            #      window (work_date / shift_end mismatch — usually a
            #      late-night check-in stored with yesterday's date).
            #      Treating those as overdue would close them with a
            #      timestamp BEFORE check_in_at, allowing a duplicate
            #      check-in for the same morning. See Divya 20 May.
            DateTime.compare(DateTime.utc_now(), grace_end) != :lt and
              DateTime.compare(grace_end, log.check_in_at) == :gt

          :error ->
            false
        end

      _ ->
        # No shift row found — fall back to 8h + 3h after check-in.
        elapsed = DateTime.diff(DateTime.utc_now(), log.check_in_at, :second)
        elapsed >= (@default_shift_minutes + @grace_minutes) * 60
    end
  end

  defp do_close!(%AttendanceLog{employee: emp} = log) do
    # Effective shift for the log's work_date — see overdue/1 comment.
    effective_shift =
      if emp && log.work_date,
        do: Payroll.HR.shift_for_date(emp, log.work_date),
        else: emp && emp.shift

    candidate_out =
      case Shifts.get_active_shift(emp && emp.company_id, effective_shift) do
        %Payroll.Shifts.Shift{end_time: end_time} when is_binary(end_time) and end_time != "" ->
          case end_time_to_utc(log.work_date, end_time) do
            {:ok, end_utc} -> DateTime.truncate(end_utc, :second)
            :error -> default_check_out_at(log)
          end

        _ ->
          default_check_out_at(log)
      end

    # Defensive guard — never stamp check_out_at BEFORE check_in_at.
    # That used to happen when work_date was off by one day (UTC vs
    # IST date confusion in do_insert_check_in/4): shift_end of the
    # wrong calendar day landed in the past, the log got "closed"
    # with a negative-duration session, and the employee could
    # check in AGAIN. Now if the computed end is earlier than the
    # check-in, fall back to check_in + default shift length.
    check_out_at =
      if log.check_in_at && DateTime.compare(candidate_out, log.check_in_at) == :lt do
        Logger.warning(
          "[AutoCheckout] log_id=#{log.id} computed end_utc #{candidate_out} is BEFORE check_in_at #{log.check_in_at} — falling back to check_in + default shift"
        )

        default_check_out_at(log)
      else
        candidate_out
      end

    stamp =
      DateTime.utc_now()
      |> DateTime.truncate(:second)
      |> DateTime.to_iso8601()

    existing = String.trim_trailing(log.note || "")
    separator = if existing == "", do: "", else: "\n"
    note = existing <> separator <> "[auto-closed: forgot to check out · #{stamp}]"

    log
    |> Ecto.Changeset.change(check_out_at: check_out_at, note: note)
    |> Repo.update!()
  end

  defp default_check_out_at(%AttendanceLog{check_in_at: t}) do
    t
    |> DateTime.add(@default_shift_minutes * 60, :second)
    |> DateTime.truncate(:second)
  end

  # Build the UTC instant corresponding to `work_date` at `HH:MM` IST.
  defp end_time_to_utc(%Date{} = work_date, end_time_str) do
    case parse_hhmm(end_time_str) do
      nil ->
        :error

      minutes ->
        end_utc =
          DateTime.new!(work_date, ~T[00:00:00], "Etc/UTC")
          |> DateTime.add(minutes * 60, :second)
          |> DateTime.add(-@ist_offset_seconds, :second)

        {:ok, end_utc}
    end
  end

  defp end_time_to_utc(_, _), do: :error

  defp parse_hhmm(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m] ->
        with {hh, ""} <- Integer.parse(h), {mm, ""} <- Integer.parse(m) do
          hh * 60 + mm
        else
          _ -> nil
        end

      _ ->
        nil
    end
  end

  defp parse_hhmm(_), do: nil
end
