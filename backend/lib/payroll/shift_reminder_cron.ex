defmodule Payroll.ShiftReminderCron do
  @moduledoc """
  Every-minute systemd timer. Fires a "your shift starts in 15
  minutes" push notification to each employee whose shift starts
  within the next 14-16 minutes of IST clock time and who hasn't
  checked in yet today.

  Why 14-16 min window:
    * Cron drift + minute-granularity of OnCalendar both shift the
      actual firing time by ±30s. A 2-minute window guarantees we
      catch the shift even if the tick is late.
    * Idempotency via the `shift_reminders` table prevents
      duplicate sends within the same window.

  Skipped conditions (per company, per employee):
    * Sundays / weekly off for THIS company
    * Company holiday today
    * Employee already has an attendance_log for today
    * Employee has an approved leave covering today
    * Employee has no device tokens registered (we log this so we
      can see how widespread the gap is — future v2 may add an
      SMS fallback for these)
    * shift_reminders row already exists for (employee, today, "push")

  Multi-tenant. Per-day shift override aware. Reads shift start
  time from the shifts table (admin-editable) with fall-through to
  the legacy Company.*_start_time columns.

  Invoke manually:
      payroll rpc 'Payroll.ShiftReminderCron.tick()'

  Or backfill for a specific minute (HH:MM IST):
      payroll rpc 'Payroll.ShiftReminderCron.tick(~U[2026-05-23 09:00:00Z])'
  """

  import Ecto.Query
  require Logger

  alias Payroll.Repo
  alias Payroll.HR.Employee
  alias Payroll.Accounts.{Company, User}
  alias Payroll.Attendance.{AttendanceLog, LeaveRequest, Holiday}
  alias Payroll.Notifications.{DeviceToken, ShiftReminder, FCM}

  @ist_offset_seconds 5 * 3600 + 30 * 60

  # Lead-time of the push relative to shift start, in minutes.
  @lead_minutes 15

  # ± half-window for matching the firing minute. Bumping this
  # widens tolerance for cron drift at the cost of a bigger chance
  # of a duplicate (deduped by the unique index anyway).
  @window_minutes 1

  @doc """
  Run one tick. Defaults to "now". Pass a UTC DateTime to backfill
  a specific minute for testing.
  """
  def tick(now_utc \\ nil)

  def tick(nil), do: tick(DateTime.utc_now() |> DateTime.truncate(:second))

  def tick(%DateTime{} = now_utc) do
    now_ist = DateTime.add(now_utc, @ist_offset_seconds, :second)
    today_ist = DateTime.to_date(now_ist)

    # Anchor: what shift-start CLOCK time would fire NOW given the
    # 15-min lead? e.g. now=06:45 IST → fire shifts starting at 07:00.
    anchor_minutes = now_ist.hour * 60 + now_ist.minute + @lead_minutes

    companies = Repo.all(from(c in Company, where: c.active == true))

    results =
      Enum.map(companies, fn c ->
        tick_for_company(c, today_ist, anchor_minutes, now_utc)
      end)

    sent = Enum.sum(Enum.map(results, fn {n, _} -> n end))
    skipped = Enum.sum(Enum.map(results, fn {_, s} -> s end))

    if sent > 0 do
      Logger.info(
        "[ShiftReminderCron] tick at #{Calendar.strftime(now_ist, "%H:%M IST")} — sent #{sent}, skipped #{skipped}"
      )
    end

    {:ok, sent}
  end

  defp tick_for_company(%Company{} = company, today, anchor_minutes, now_utc) do
    # Skip Sundays & company holidays for THIS company. Other
    # companies in the system may have different weekly-off days,
    # so the check is per-company.
    if company_off?(company, today) do
      {0, 0}
    else
      shifts_in_window = active_shifts_firing_now(company, anchor_minutes)
      do_company(company, today, shifts_in_window, now_utc)
    end
  end

  defp do_company(_company, _today, [], _now_utc), do: {0, 0}

  defp do_company(%Company{} = company, today, shifts_in_window, now_utc) do
    employees = list_target_employees(company.id, today)

    # Group employees by their EFFECTIVE shift for today (handling
    # per-day overrides). The cron then walks the matching shifts.
    overrides = bulk_overrides_today(company.id, today)

    Enum.reduce(employees, {0, 0}, fn emp, {sent, skipped} ->
      effective_shift = Map.get(overrides, emp.id, emp.shift)

      if effective_shift in shifts_in_window do
        case maybe_send(emp, today, effective_shift, now_utc) do
          :sent -> {sent + 1, skipped}
          :skipped -> {sent, skipped + 1}
        end
      else
        {sent, skipped}
      end
    end)
  end

  defp company_off?(%Company{} = company, %Date{} = today) do
    weekly_off = company.weekly_off_days || [7]
    dow = Date.day_of_week(today)

    cond do
      dow in weekly_off ->
        true

      Repo.exists?(
        from h in Holiday,
          where: h.company_id == ^company.id and h.date == ^today
      ) ->
        true

      true ->
        false
    end
  end

  # Returns the list of shift codes whose start time matches the
  # current cron tick (within @window_minutes). Reads from the
  # shifts table; falls back to legacy company.*_start_time for the
  # four built-in codes if the shifts row is missing.
  defp active_shifts_firing_now(%Company{} = company, anchor_minutes) do
    # Direct query against the shifts table — we don't have a
    # Scope here, and the cron is system-level (no user). The
    # convention elsewhere in this module is to bypass the
    # context module's Scope-required functions for cron paths.
    shifts =
      from(s in Payroll.Shifts.Shift,
        where: s.company_id == ^company.id and s.active == true,
        select: %{code: s.code, start_time: s.start_time}
      )
      |> Repo.all()
      |> Enum.filter(& &1.start_time)

    fallback_codes =
      ~w(morning evening tech ops)
      |> Enum.reject(fn code -> Enum.any?(shifts, &(&1.code == code)) end)

    legacy =
      Enum.map(fallback_codes, fn code ->
        %{code: code, start_time: legacy_start_time(company, code)}
      end)
      |> Enum.reject(&is_nil(&1.start_time))

    (shifts ++ legacy)
    |> Enum.filter(fn s ->
      case parse_hhmm(s.start_time) do
        {:ok, mins} ->
          abs(mins - anchor_minutes) <= @window_minutes

        _ ->
          false
      end
    end)
    |> Enum.map(& &1.code)
  end

  defp legacy_start_time(%Company{} = c, "morning"), do: c.morning_start_time || "07:00"
  defp legacy_start_time(%Company{} = c, "evening"), do: c.evening_start_time || "15:00"
  defp legacy_start_time(%Company{} = c, "tech"), do: c.tech_start_time || "09:00"
  defp legacy_start_time(%Company{} = c, "ops"), do: c.ops_start_time || "09:00"
  defp legacy_start_time(_, _), do: nil

  # Active employees in the company who DON'T already have a
  # log or approved leave for today. The cron filters again per-shift
  # but this gets the candidate set down before the per-employee work.
  defp list_target_employees(company_id, today) do
    on_leave_ids =
      from(lr in LeaveRequest,
        where:
          lr.status == "approved" and
            lr.start_date <= ^today and lr.end_date >= ^today,
        select: lr.employee_id
      )
      |> Repo.all()
      |> MapSet.new()

    checked_in_ids =
      from(l in AttendanceLog,
        where: l.work_date == ^today and not is_nil(l.check_in_at),
        select: l.employee_id
      )
      |> Repo.all()
      |> MapSet.new()

    skip = MapSet.union(on_leave_ids, checked_in_ids)

    from(e in Employee,
      where: e.company_id == ^company_id and e.status == "active",
      select: %{id: e.id, user_id: e.user_id, shift: e.shift}
    )
    |> Repo.all()
    |> Enum.reject(&MapSet.member?(skip, &1.id))
  end

  defp bulk_overrides_today(company_id, today) do
    from(s in Payroll.HR.ShiftOverride,
      join: e in Employee,
      on: e.id == s.employee_id,
      where: e.company_id == ^company_id and s.date == ^today,
      select: {s.employee_id, s.shift}
    )
    |> Repo.all()
    |> Map.new()
  end

  defp maybe_send(emp, today, shift, now_utc) do
    # Idempotency check — unique index on (employee, work_date, kind)
    # so a parallel/duplicate cron tick can't double-send.
    case Repo.get_by(ShiftReminder, employee_id: emp.id, work_date: today, kind: "push") do
      nil ->
        do_send(emp, today, shift, now_utc)

      _existing ->
        :skipped
    end
  end

  defp do_send(emp, today, shift, now_utc) do
    tokens =
      from(d in DeviceToken,
        where: d.user_id == ^emp.user_id,
        order_by: [desc: d.last_seen_at],
        select: d
      )
      |> Repo.all()

    name = employee_first_name(emp.user_id)

    title = "Shift starts in 15 min"
    body = "Hi #{name}, your shift is about to start. Open the app to check in."

    {delivered_at, error} =
      cond do
        tokens == [] ->
          {nil, "no_token"}

        true ->
          send_to_tokens(tokens, title, body)
      end

    %ShiftReminder{}
    |> ShiftReminder.changeset(%{
      employee_id: emp.id,
      work_date: today,
      kind: "push",
      shift: shift,
      delivered_at: delivered_at,
      error: error
    })
    |> Repo.insert()

    _ = now_utc

    if is_nil(error), do: :sent, else: :skipped
  end

  defp send_to_tokens(tokens, title, body) do
    {ok_count, last_err} =
      Enum.reduce(tokens, {0, nil}, fn t, {ok, err} ->
        case FCM.send(t.fcm_token, title, body, %{kind: "shift_start"}) do
          {:ok, :sent} ->
            {ok + 1, err}

          {:error, :unregistered} ->
            # Token is dead — drop it from the table so we don't
            # waste FCM quota on it. The mobile app will re-register
            # on next sign-in.
            Repo.delete(t)
            {ok, :unregistered}

          {:error, reason} ->
            {ok, reason}
        end
      end)

    if ok_count > 0 do
      {DateTime.utc_now() |> DateTime.truncate(:second), nil}
    else
      {nil, inspect(last_err) |> String.slice(0, 120)}
    end
  end

  defp employee_first_name(user_id) do
    case Repo.get(User, user_id) do
      %User{name: n} when is_binary(n) and n != "" -> n |> String.split(" ", parts: 2) |> List.first()
      _ -> "there"
    end
  end

  defp parse_hhmm(s) when is_binary(s) do
    case String.split(s, ":", parts: 2) do
      [h, m] ->
        with {hh, ""} <- Integer.parse(h),
             {mm, ""} <- Integer.parse(m),
             true <- hh in 0..23 and mm in 0..59 do
          {:ok, hh * 60 + mm}
        else
          _ -> :error
        end

      _ ->
        :error
    end
  end

  defp parse_hhmm(_), do: :error
end
