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
    open_logs =
      from(al in AttendanceLog,
        join: e in Employee, on: e.id == al.employee_id,
        where:
          not is_nil(al.check_in_at) and is_nil(al.check_out_at) and
            e.status == "active",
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
    case Shifts.get_active_shift(emp && emp.company_id, emp && emp.shift) do
      %Payroll.Shifts.Shift{end_time: end_time} when is_binary(end_time) and end_time != "" ->
        case end_time_to_utc(log.work_date, end_time) do
          {:ok, end_utc} ->
            grace_end = DateTime.add(end_utc, @grace_minutes * 60, :second)
            DateTime.compare(DateTime.utc_now(), grace_end) != :lt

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
    check_out_at =
      case Shifts.get_active_shift(emp && emp.company_id, emp && emp.shift) do
        %Payroll.Shifts.Shift{end_time: end_time} when is_binary(end_time) and end_time != "" ->
          case end_time_to_utc(log.work_date, end_time) do
            {:ok, end_utc} -> DateTime.truncate(end_utc, :second)
            :error -> default_check_out_at(log)
          end

        _ ->
          default_check_out_at(log)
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
