defmodule Payroll.EventSnapshotCron do
  @moduledoc """
  Periodic cron that fires the auto-snapshot for one-day "event shifts"
  at the appropriate IST moments — `start_time + 1h` for check-in,
  `end_time + 1h` for check-out. Modeled on the fixed-schedule
  recurring-shift snapshots (Kitchen AM, etc.) but driven by data
  because event shifts have arbitrary times per day.

  Designed to run every ~5 min from systemd:

      payroll rpc 'Payroll.EventSnapshotCron.tick()'

  Per-shift `snapshot_check_in_fired_at` / `snapshot_check_out_fired_at`
  columns (see migration 20260529120000) prevent re-dispatch on
  subsequent ticks. Stale events from previous dates are ignored — we
  only look at today's IST date.
  """

  import Ecto.Query
  alias Payroll.{Repo, AttendanceSnapshot}
  alias Payroll.Shifts.Shift
  require Logger

  # Snapshots fire 1h after the corresponding shift moment, matching
  # the recurring-shift convention (Kitchen AM start 07:00 → snapshot
  # 08:00 IST). Adjust if business changes its mind on cadence.
  @offset_minutes 60

  def tick do
    today_ist = ist_today()
    now_utc = DateTime.utc_now() |> DateTime.truncate(:second)

    events =
      Repo.all(
        from s in Shift,
          where: s.active == true and s.event_date == ^today_ist
      )

    Enum.each(events, fn s -> maybe_fire(s, now_utc) end)
    :ok
  end

  defp maybe_fire(%Shift{} = shift, now_utc) do
    # If the owner picked an explicit snapshot time on the Teams page,
    # honor it as-is (no offset). Otherwise fall back to the original
    # convention: shift_moment + 1h, matching recurring-shift cadence.
    {ci_hhmm, ci_offset} =
      case shift.check_in_snapshot_at do
        nil -> {shift.start_time, @offset_minutes}
        explicit -> {explicit, 0}
      end

    {co_hhmm, co_offset} =
      case shift.check_out_snapshot_at do
        nil -> {shift.end_time, @offset_minutes}
        explicit -> {explicit, 0}
      end

    maybe_fire_phase(shift, :check_in, ci_hhmm, ci_offset, now_utc)
    maybe_fire_phase(shift, :check_out, co_hhmm, co_offset, now_utc)
  end

  defp maybe_fire_phase(shift, phase, hhmm, offset_minutes, now_utc) do
    already_fired? =
      case phase do
        :check_in -> not is_nil(shift.snapshot_check_in_fired_at)
        :check_out -> not is_nil(shift.snapshot_check_out_fired_at)
      end

    cond do
      already_fired? ->
        :skip

      is_nil(hhmm) ->
        :skip

      true ->
        case fire_time_utc(shift.event_date, hhmm, offset_minutes) do
          %DateTime{} = fire_at ->
            if DateTime.compare(now_utc, fire_at) != :lt do
              AttendanceSnapshot.dispatch_event_shift(shift.id, phase)
              stamp_fired(shift.id, phase, now_utc)
            end

          _ ->
            :skip
        end
    end
  end

  defp stamp_fired(shift_id, :check_in, ts) do
    Repo.update_all(
      from(s in Shift, where: s.id == ^shift_id),
      set: [snapshot_check_in_fired_at: ts]
    )
  end

  defp stamp_fired(shift_id, :check_out, ts) do
    Repo.update_all(
      from(s in Shift, where: s.id == ^shift_id),
      set: [snapshot_check_out_fired_at: ts]
    )
  end

  # `date` at `hhmm` IST + `offset_minutes`, returned as UTC DateTime.
  # IST = UTC + 5:30, so subtract 19,800 seconds to land back in UTC.
  # offset_minutes is 0 when the owner picked an explicit snapshot time,
  # @offset_minutes (60) when falling back to start/end + 1h.
  defp fire_time_utc(%Date{} = date, hhmm, offset_minutes) when is_binary(hhmm) do
    case String.split(hhmm, ":") do
      [h, m] ->
        with {hh, ""} <- Integer.parse(h),
             {mm, ""} <- Integer.parse(m) do
          total_minutes = hh * 60 + mm + offset_minutes

          DateTime.new!(date, ~T[00:00:00], "Etc/UTC")
          |> DateTime.add(total_minutes * 60 - 19_800, :second)
        else
          _ -> nil
        end

      _ ->
        nil
    end
  end

  defp fire_time_utc(_, _, _), do: nil

  defp ist_today do
    DateTime.utc_now()
    |> DateTime.add(19_800, :second)
    |> DateTime.to_date()
  end
end
