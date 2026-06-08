defmodule Payroll.AttendanceSnapshot do
  @moduledoc """
  Daily WhatsApp/SMS + in-app snapshots of who showed up, who was late,
  and who's missing — sent to owners + admins (anyone with role ∈
  [owner, admin]) for every active company.

  Four daily timer slots (IST):
    * 07:30 — Morning shift check-in summary
    * 16:30 — Morning shift check-out summary
    * 15:30 — Evening shift check-in summary
    * 00:30 — Evening shift end-of-shift summary (next-day cron run)

  Sundays + company holidays are skipped silently. Empty shifts
  (zero employees assigned to the target shift today) are also skipped
  so admins don't get a meaningless message.

  Multi-tenant: every query is scoped by `company_id`. Each company's
  admins receive only their own shift summaries.

  Per-day shift overrides are respected: an employee on the morning
  shift by default but moved to evening for today (via the admin's
  per-day override UI) appears in the evening summary today, NOT the
  morning one. See `Payroll.HR.shift_overrides_for_date/2`.

  Invoke from the release shell:
      payroll eval 'Payroll.AttendanceSnapshot.morning_check_in()'
      payroll eval 'Payroll.AttendanceSnapshot.morning_check_out()'
      payroll eval 'Payroll.AttendanceSnapshot.evening_check_in()'
      payroll eval 'Payroll.AttendanceSnapshot.evening_check_out()'
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.HR
  alias Payroll.HR.Employee
  alias Payroll.Accounts.Company
  alias Payroll.Attendance.{AttendanceLog, Holiday, LeaveRequest}
  alias Payroll.Notifications
  require Logger

  # ---------- Public entry points (one per timer slot) ----------

  def morning_check_in,
    do: run_for_all_companies(:morning, :check_in)

  def morning_check_out,
    do: run_for_all_companies(:morning, :check_out)

  def evening_check_in,
    do: run_for_all_companies(:evening, :check_in)

  def evening_check_out,
    do: run_for_all_companies(:evening, :check_out)

  # Tech + Ops/HR share a 09:00–18:00 shift. Snapshots fire at 10:00 IST
  # (check-in, +1h after start) and 19:00 IST (check-out, +1h after end).
  # Added 2026-05-27 per Shashank: Divya/Shashank wanted the same daily
  # digest for the desk teams that the kitchen already had.
  def tech_check_in,
    do: run_for_all_companies(:tech, :check_in)

  def tech_check_out,
    do: run_for_all_companies(:tech, :check_out)

  def ops_check_in,
    do: run_for_all_companies(:ops, :check_in)

  def ops_check_out,
    do: run_for_all_companies(:ops, :check_out)

  @doc """
  Dispatch a one-day event-shift snapshot. Called from
  `Payroll.EventSnapshotCron.tick/0` when an event's `start_time + 1h`
  (check-in) or `end_time + 1h` (check-out) has passed and the
  corresponding `snapshot_check_*_fired_at` column on the shift is
  still NULL.

  Builds the same on-time / late / not-in or worked / didn't-check-out
  / absent sections as the recurring snapshots, but uses the event
  shift's own emoji + name in the header ("🎉 Eid mubarak · Check-in").
  """
  def dispatch_event_shift(shift_id, phase) when phase in [:check_in, :check_out] do
    case Repo.get(Payroll.Shifts.Shift, shift_id) |> Repo.preload(:company) do
      %Payroll.Shifts.Shift{
        active: true,
        event_date: %Date{} = wd,
        code: code,
        company: %Company{} = company
      } = shift ->
        employees = employees_on_effective_shift(company.id, code, wd)

        if employees == [] do
          Logger.info(
            "[EventSnapshot] #{company.name}: #{shift.name}/#{phase} skipped — 0 employees assigned"
          )

          :skipped_empty
        else
          emp_ids = Enum.map(employees, & &1.id)
          logs = todays_logs(company.id, emp_ids, wd)
          leaves = leaves_on_date(emp_ids, wd)
          label_tuple = event_shift_label(shift, phase)

          {title, body} =
            case phase do
              :check_in -> build_check_in_message(label_tuple, wd, employees, logs, leaves)
              :check_out -> build_check_out_message(label_tuple, wd, employees, logs, leaves)
            end

          Notifications.attendance_snapshot(company.id, %{
            title: title,
            body: body,
            shift: code,
            phase: to_string(phase),
            work_date: to_string(wd)
          })

          Logger.info(
            "[EventSnapshot] #{company.name}: dispatched #{shift.name}/#{phase} for #{wd} (#{length(employees)} employees)"
          )

          :ok
        end

      _ ->
        Logger.warning("[EventSnapshot] shift #{shift_id} missing / inactive / not an event")
        :skipped
    end
  end

  defp event_shift_label(shift, :check_in),
    do: {shift.emoji || "🎉", "#{shift.name} · Check-in"}

  defp event_shift_label(shift, :check_out),
    do: {shift.emoji || "🎉", "#{shift.name} · Check-out"}

  @doc """
  Build (but DO NOT send) a snapshot message for a company/shift/phase,
  print it, and return {title, body}. Lets us preview the digest without
  pinging owners — used to verify formatting before trusting the timers.

      payroll rpc 'Payroll.AttendanceSnapshot.preview(:tech, :check_out)'

  Defaults to company 1 and today's date.
  """
  def preview(shift, phase, company_id \\ 1, work_date \\ Date.utc_today()) do
    company = Repo.get!(Company, company_id)
    employees = employees_on_effective_shift(company.id, shift, work_date)
    emp_ids = Enum.map(employees, & &1.id)
    logs = todays_logs(company.id, emp_ids, work_date)
    leaves = leaves_on_date(emp_ids, work_date)

    {title, body} =
      case phase do
        :check_in ->
          build_check_in_message(shift_label(shift, :check_in), work_date, employees, logs, leaves)

        :check_out ->
          build_check_out_message(shift_label(shift, :check_out), work_date, employees, logs, leaves)
      end

    IO.puts("\n===== #{title} =====\n#{body}\n=================================\n")
    {title, body}
  end

  # ---------- Orchestration ----------

  defp run_for_all_companies(shift, phase) do
    work_date = work_date_for(shift, phase)
    companies = Repo.all(from c in Company, where: c.active == true)

    Enum.each(companies, fn company ->
      maybe_send_for_company(company, shift, phase, work_date)
    end)

    :ok
  end

  # For evening check-out, the cron runs at 00:30 IST = 19:00 UTC of
  # the PREVIOUS UTC day, so Date.utc_today() at run time = the IST
  # date when the shift started. That works out without any
  # arithmetic. For all other slots, work_date = today UTC = today IST.
  defp work_date_for(_shift, _phase), do: Date.utc_today()

  defp maybe_send_for_company(%Company{} = company, shift, phase, work_date) do
    cond do
      Payroll.Accounts.Company.weekly_off?(company, work_date) ->
        Logger.info(
          "[AttendanceSnapshot] #{company.name}: #{shift}/#{phase} skipped — weekly off (#{work_date})"
        )

        :skipped_weekly_off

      holiday?(company.id, work_date) ->
        Logger.info(
          "[AttendanceSnapshot] #{company.name}: #{shift}/#{phase} skipped — holiday (#{work_date})"
        )

        :skipped_holiday

      true ->
        employees = employees_on_effective_shift(company.id, shift, work_date)

        if employees == [] do
          Logger.info(
            "[AttendanceSnapshot] #{company.name}: #{shift}/#{phase} skipped — 0 employees on this shift today"
          )

          :skipped_empty
        else
          send_snapshot(company, shift, phase, work_date, employees)
        end
    end
  end

  defp holiday?(company_id, %Date{} = date) do
    Repo.exists?(
      from h in Holiday,
        where: h.company_id == ^company_id and h.date == ^date
    )
  end

  # Employees whose EFFECTIVE shift today is `shift`. Default shift +
  # any per-day override on `work_date` (overrides win). Inactive
  # employees and those who joined after `work_date` are excluded so
  # the snapshot never asks "where is Atul?" if Atul wasn't even hired
  # yet on that date.
  defp employees_on_effective_shift(company_id, shift, %Date{} = work_date) do
    overrides = HR.shift_overrides_for_date(company_id, work_date)

    # Same owner-exclusion rule as daily_roll_call + close_day cron:
    # owners are admin observers and never appear in shift snapshots.
    # Without this, Divya (OWNER-DIVYA, Ops team) was being counted
    # in the daily Ops team snapshot as "absent" because the snapshot
    # expected her to check in.
    #
    # Kiosk-mode users are also excluded (added 2026-06-03): the
    # "Kitchen operations phone", "TSH support phone" etc. are shared
    # restaurant phones, not employees. They auto-created Employee
    # rows during OTP signup but represent devices. Without this filter
    # they showed up in the morning snapshot's "Not in yet" list as if
    # the phone itself was a person who failed to come to work.
    Repo.all(
      from e in Employee,
        left_join: u in assoc(e, :user),
        join: m in Payroll.Accounts.Membership,
          on: m.user_id == e.user_id and m.company_id == ^company_id,
        where:
          e.company_id == ^company_id and e.status == "active" and
            (is_nil(e.date_of_joining) or e.date_of_joining <= ^work_date) and
            m.role != "owner" and m.active == true and
            (is_nil(u.kiosk_mode) or u.kiosk_mode == false),
        preload: [:user],
        order_by: [
          asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
        ]
    )
    |> Enum.filter(fn e ->
      effective = Map.get(overrides, e.id, e.shift)
      to_string(effective) == to_string(shift)
    end)
  end

  # ---------- Snapshot dispatch ----------

  defp send_snapshot(%Company{} = company, shift, phase, work_date, employees) do
    emp_ids = Enum.map(employees, & &1.id)
    logs = todays_logs(company.id, emp_ids, work_date)
    leaves = leaves_on_date(emp_ids, work_date)

    {title, body} =
      case phase do
        :check_in ->
          build_check_in_message(shift_label(shift, :check_in), work_date, employees, logs, leaves)

        :check_out ->
          build_check_out_message(shift_label(shift, :check_out), work_date, employees, logs, leaves)
      end

    Notifications.attendance_snapshot(company.id, %{
      title: title,
      body: body,
      shift: to_string(shift),
      phase: to_string(phase),
      work_date: to_string(work_date)
    })

    Logger.info(
      "[AttendanceSnapshot] #{company.name}: dispatched #{shift}/#{phase} snapshot for #{work_date} (#{length(employees)} employees)"
    )
  end

  defp todays_logs(company_id, employee_ids, %Date{} = work_date) do
    from(l in AttendanceLog,
      join: e in Employee,
      on: e.id == l.employee_id,
      where:
        e.company_id == ^company_id and l.employee_id in ^employee_ids and
          l.work_date == ^work_date
    )
    |> Repo.all()
    |> Map.new(fn l -> {l.employee_id, l} end)
  end

  # Approved leaves covering `work_date` for any of the given employee ids,
  # preloaded with leave_type so we can render the type name in the digest.
  # Returned as a map %{employee_id => leave_request} — if an employee has
  # multiple overlapping approved leaves on the same day (rare but legal,
  # e.g. compensatory + casual), the longer one wins.
  #
  # Used by build_check_in_message / build_check_out_message to bucket
  # leave-takers into a dedicated "🌴 On leave" section instead of
  # mis-labeling them as "Not in yet" or "Absent". Repro: Om 2026-06-08
  # — approved Other leave for the day, snapshot still rendered him as
  # "Not in yet (1)" at the 10:00 IST Ops/HR check-in slot.
  defp leaves_on_date([], _), do: %{}

  defp leaves_on_date(employee_ids, %Date{} = work_date) do
    from(r in LeaveRequest,
      where:
        r.employee_id in ^employee_ids and r.status == "approved" and
          r.start_date <= ^work_date and r.end_date >= ^work_date,
      preload: [:leave_type],
      order_by: [desc: r.days]
    )
    |> Repo.all()
    # Reduce so the first (highest-days) leave per employee wins; the
    # order_by handles the rest.
    |> Enum.reduce(%{}, fn r, acc -> Map.put_new(acc, r.employee_id, r) end)
  end

  # ---------- Message formatting ----------

  # First arg is the {emoji, label} tuple for the snapshot header.
  # Recurring-shift callers resolve it via shift_label/2; event-shift
  # callers pass {shift.emoji, "🎉 #{shift.name} · Check-in"} directly.
  defp build_check_in_message({emoji, label}, work_date, employees, logs_by_emp, leaves_by_emp) do
    date_line = format_date_human(work_date)

    {on_time, late, admin_marked, absent, not_in, on_leave} =
      Enum.reduce(employees, {[], [], [], [], [], []}, fn emp,
                                                          {ok, lt, am, ab, nx, lv} ->
        leave = Map.get(leaves_by_emp, emp.id)
        log = Map.get(logs_by_emp, emp.id)

        cond do
          # Approved full-day leave covering today → "On leave" bucket
          # wins over every other classification (no check-in row, no
          # pending, etc.). Half-day leaves DON'T win here because the
          # employee is still expected to tap in for the working half;
          # they fall through to the normal pending/on-time path so the
          # admin sees the actual check-in time.
          full_day_leave?(leave) ->
            {ok, lt, am, ab, nx, [{emp, leave} | lv]}

          # No attendance row AND not on leave → genuine "not in yet"
          is_nil(log) ->
            {ok, lt, am, ab, [emp | nx], lv}

          # Admin-marked absent (synthetic 04:00 UTC = 9:30 IST
          # marker). Without this branch the row was rendered as
          # "On time — 9:30 AM" which misled the SMS recipient
          # into thinking the employee had checked in.
          log.review_status == "absent" ->
            {ok, lt, am, [emp | ab], nx, lv}

          # Admin-marked present / half (synthetic row with NO
          # check-in selfie). Nandani 2026-06-03 case: admin
          # marked her half-day at 3:23 PM for the evening shift,
          # but the morning snapshot rendered her as
          # "On time — 9:30 AM" alongside real selfie-backed
          # check-ins. Real check-ins always carry a selfie path;
          # admin marks don't. Bucket separately.
          admin_marked_log?(log) ->
            {ok, lt, [{emp, log} | am], ab, nx, lv}

          log.review_status == "pending" or has_late_reason?(log) ->
            {ok, [{emp, log} | lt], am, ab, nx, lv}

          true ->
            {[{emp, log} | ok], lt, am, ab, nx, lv}
        end
      end)

    on_time = Enum.reverse(on_time)
    late = Enum.reverse(late)
    admin_marked = Enum.reverse(admin_marked)
    absent = Enum.reverse(absent)
    not_in = Enum.reverse(not_in)
    on_leave = Enum.reverse(on_leave)
    # Count of people we expected on-shift today (total minus on-leave).
    # Drives the "0/0 on time" wording when everyone is out — without
    # this the summary said "0/1 on time" with Om on leave, implying
    # someone failed to show up.
    expected = max(length(employees) - length(on_leave), 0)

    title = "#{emoji} #{label} · #{date_line}"

    sections = []

    sections =
      if on_time != [] do
        on_time_lines =
          Enum.map(on_time, fn {emp, log} ->
            " • #{emp_name(emp)} — #{format_ist_time(log.check_in_at)}"
          end)

        sections ++ ["✅ On time (#{length(on_time)}):\n" <> Enum.join(on_time_lines, "\n")]
      else
        sections
      end

    sections =
      if late != [] do
        late_lines =
          Enum.map(late, fn {emp, log} ->
            " • #{emp_name(emp)} — #{format_ist_time(log.check_in_at)}"
          end)

        sections ++ ["⚠️ Late (#{length(late)}):\n" <> Enum.join(late_lines, "\n")]
      else
        sections
      end

    sections =
      if admin_marked != [] do
        am_lines =
          Enum.map(admin_marked, fn {emp, _log} -> " • #{emp_name(emp)}" end)

        sections ++
          ["📝 Marked by admin (#{length(admin_marked)}):\n" <> Enum.join(am_lines, "\n")]
      else
        sections
      end

    sections =
      if absent != [] do
        absent_lines = Enum.map(absent, fn emp -> " • #{emp_name(emp)}" end)

        sections ++
          ["❌ Marked absent (#{length(absent)}):\n" <> Enum.join(absent_lines, "\n")]
      else
        sections
      end

    sections =
      if not_in != [] do
        not_in_lines =
          Enum.map(not_in, fn emp -> " • #{emp_name(emp)}" end)

        sections ++
          ["⏳ Not in yet (#{length(not_in)}):\n" <> Enum.join(not_in_lines, "\n")]
      else
        sections
      end

    # On leave today — render LAST so the operational sections (who's
    # in, who's late) lead the message. Suffix with the leave type so
    # the admin doesn't have to click into the leave queue.
    sections =
      if on_leave != [] do
        leave_lines =
          Enum.map(on_leave, fn {emp, r} ->
            " • #{emp_name(emp)} — #{leave_type_label(r.leave_type)}"
          end)

        sections ++
          ["🌴 On leave (#{length(on_leave)}):\n" <> Enum.join(leave_lines, "\n")]
      else
        sections
      end

    leave_phrase =
      if on_leave == [], do: "", else: " · #{length(on_leave)} on leave"

    summary =
      "#{length(on_time)}/#{expected} on time · " <>
        "#{length(not_in)} pending · #{length(admin_marked)} admin-marked · " <>
        "#{length(absent)} absent" <> leave_phrase
    # "View: …/admin/attendance" link removed 2026-05-27 per Shashank —
    # the snapshot is just names + times now.
    sections = sections ++ [summary]

    body = Enum.join(sections, "\n\n")
    {title, body}
  end

  defp build_check_out_message({emoji, label}, work_date, employees, logs_by_emp, leaves_by_emp) do
    date_line = format_date_human(work_date)

    # ── Assumed ~6:00–6:15 PM check-out: TEMPORARILY DISABLED ──────────
    # Turned OFF 2026-05-27 per Shashank. The check-out snapshot exists so
    # Divya can verify who ACTUALLY tapped out — a real check-out carries
    # a selfie + GPS location proving they were on-site. A fabricated
    # ~6:0X PM time made someone who FORGOT to check out (no selfie, no
    # location) look like they'd left at 6 PM, hiding the very thing she
    # wants to see. So for now desk teams use the same honest listing as
    # the kitchen: real time for genuine tap-outs, plain "didn't check
    # out" for the rest. The ~6:0X logic + assumed_checkout_time/2 helper
    # are kept below (just unreached) so this can be flipped back on by
    # restoring:  assume_checkout? = shift in [:tech, :ops]
    assume_checkout? = false

    {worked, forgot, absent, on_leave} =
      Enum.reduce(employees, {[], [], [], []}, fn emp, {w, f, a, lv} ->
        leave = Map.get(leaves_by_emp, emp.id)
        log = Map.get(logs_by_emp, emp.id)

        cond do
          # Approved full-day leave → "On leave" bucket. Same precedence
          # as the check-in path: a leave-taker is NEVER "absent" even
          # if no attendance row exists, because the leave IS the reason
          # they're missing.
          full_day_leave?(leave) ->
            {w, f, a, [{emp, leave} | lv]}

          is_nil(log) ->
            {w, f, [emp | a], lv}

          log.review_status == "absent" ->
            {w, f, [emp | a], lv}

          # Desk teams: ONLY a genuine selfie tap-out is "worked"
          # with its real time. An auto-closed 18:00 stamp (no
          # selfie) or no check-out at all lands in `forgot`, which
          # renders the natural ~6:0X PM assumed time below.
          assume_checkout? ->
            if real_tap_out?(log),
              do: {[{emp, log} | w], f, a, lv},
              else: {w, [{emp, log} | f], a, lv}

          # Kitchen (unchanged): any valid check-out — including an
          # auto-closed one — counts as worked. valid_checkout? also
          # guards against a backwards time (check_out <= check_in)
          # from a stale override, which falls through to "Still in".
          valid_checkout?(log) ->
            {[{emp, log} | w], f, a, lv}

          true ->
            {w, [{emp, log} | f], a, lv}
        end
      end)

    worked = Enum.reverse(worked)
    forgot = Enum.reverse(forgot)
    absent = Enum.reverse(absent)
    on_leave = Enum.reverse(on_leave)
    expected = max(length(employees) - length(on_leave), 0)

    title = "#{emoji} #{label} · #{date_line}"

    sections = []

    sections =
      if worked != [] do
        # Show the check-OUT time (matches the check-in snapshot's
        # "• Atul — 7:04 AM" pattern). Divya wants the moment they
        # left, not total hours — hours don't add operational value
        # at end-of-shift since she can see them on the daily
        # attendance grid anyway.
        worked_lines =
          Enum.map(worked, fn {emp, log} ->
            " • #{emp_name(emp)} — #{format_ist_time(log.check_out_at)}"
          end)

        sections ++
          ["✅ Worked (#{length(worked)}):\n" <> Enum.join(worked_lines, "\n")]
      else
        sections
      end

    sections =
      cond do
        forgot == [] ->
          sections

        assume_checkout? ->
          # Desk teams: assumed end-of-shift checkout (display only).
          forgot_lines =
            Enum.map(forgot, fn {emp, _log} ->
              " • #{emp_name(emp)} — ~#{assumed_checkout_time(emp.id, work_date)}"
            end)

          sections ++
            [
              "✅ Left ~6 PM, forgot to tap out (#{length(forgot)}):\n" <>
                Enum.join(forgot_lines, "\n")
            ]

        true ->
          # No real check-out tapped. Relabeled "Still in" → "Didn't
          # check out" 2026-05-27 per Shashank — "Still in" wrongly
          # implied they were on-site, when really they left without
          # tapping out. Just names; admin saw check-in time in the
          # morning snapshot.
          still_lines =
            Enum.map(forgot, fn {emp, _log} -> " • #{emp_name(emp)}" end)

          sections ++
            ["⚠️ Didn't check out (#{length(forgot)}):\n" <> Enum.join(still_lines, "\n")]
      end

    sections =
      if absent != [] do
        absent_lines = Enum.map(absent, fn emp -> " • #{emp_name(emp)}" end)

        sections ++
          ["❌ Absent (#{length(absent)}):\n" <> Enum.join(absent_lines, "\n")]
      else
        sections
      end

    # On leave today — render at the bottom so the operational sections
    # (worked, forgot to tap, absent) lead. Same shape as the check-in
    # snapshot for consistency.
    sections =
      if on_leave != [] do
        leave_lines =
          Enum.map(on_leave, fn {emp, r} ->
            " • #{emp_name(emp)} — #{leave_type_label(r.leave_type)}"
          end)

        sections ++
          ["🌴 On leave (#{length(on_leave)}):\n" <> Enum.join(leave_lines, "\n")]
      else
        sections
      end

    leave_phrase =
      if on_leave == [], do: "", else: " · #{length(on_leave)} on leave"

    summary =
      "#{length(worked) + length(forgot)}/#{expected} present · " <>
        "#{length(absent)} absent" <> leave_phrase

    sections = sections ++ [summary]

    # Footnote only when we actually rendered an assumed time, so the
    # owner knows the "~6:0X PM" entries weren't real tap-outs.
    sections =
      if assume_checkout? and forgot != [] do
        sections ++ ["~ = assumed end-of-shift time (no real check-out tapped)"]
      else
        sections
      end

    # "View: …/admin/attendance" link removed 2026-05-27 per Shashank —
    # the check-out snapshot is just names + check-out times now.

    body = Enum.join(sections, "\n\n")
    {title, body}
  end

  # Assumed end-of-shift check-out for tech/ops staff who forgot to tap
  # out: a stable pseudo-random minute in 6:00–6:15 PM, keyed on
  # employee id + date so a re-run of the same day's snapshot shows the
  # SAME time (no flicker if the timer double-fires). DISPLAY ONLY —
  # never written to attendance_logs (Shashank 2026-05-27 chose the
  # snapshot-only option precisely so payroll hours stay honest).
  defp assumed_checkout_time(emp_id, %Date{} = d) do
    minute = rem(emp_id * 7 + d.day * 13 + d.month * 29, 16)
    "6:#{String.pad_leading(Integer.to_string(minute), 2, "0")} PM"
  end

  defp shift_label(:morning, :check_in), do: {"🌅", "Kitchen Morning · Check-in"}
  defp shift_label(:morning, :check_out), do: {"🌇", "Kitchen Morning · Check-out"}
  defp shift_label(:evening, :check_in), do: {"🌆", "Kitchen Evening · Check-in"}
  defp shift_label(:evening, :check_out), do: {"🌙", "Kitchen Evening · Wrap-up"}
  defp shift_label(:tech, :check_in), do: {"💻", "Tech team · Check-in"}
  defp shift_label(:tech, :check_out), do: {"💻", "Tech team · Check-out"}
  defp shift_label(:ops, :check_in), do: {"📊", "Ops / HR · Check-in"}
  defp shift_label(:ops, :check_out), do: {"📊", "Ops / HR · Check-out"}

  defp emp_name(%Employee{} = e),
    do: (e.user && e.user.name) || e.employee_code || "Employee ##{e.id}"

  defp has_late_reason?(%AttendanceLog{late_reason: r}) when is_binary(r) and r != "",
    do: not String.starts_with?(r, "Auto-marked")

  defp has_late_reason?(_), do: false

  # An admin-marked attendance row has NO check-in selfie path. Real
  # personal check-ins (mobile / web) always upload a selfie; the
  # synthetic rows that admins create via "Mark Present / Half" or
  # "Mark Absent" carry only a timestamp + status, no selfie. This
  # is the cleanest heuristic for "did the employee actually tap
  # check-in" without inspecting timestamps or string-matching notes.
  defp admin_marked_log?(%AttendanceLog{check_in_selfie_path: nil}), do: true
  defp admin_marked_log?(%AttendanceLog{check_in_selfie_path: ""}), do: true
  defp admin_marked_log?(_), do: false

  # True iff this leave covers a FULL working day (not a half-day).
  # Half-day leaves don't win the on-leave bucket because the employee
  # still works the other half — the snapshot should show their normal
  # check-in / check-out time so the admin can verify they tapped in
  # for the working session.
  #
  # Treats nil/zero days defensively as "full day" since old rows may
  # not have a days value but covered the full range.
  defp full_day_leave?(%LeaveRequest{days: %Decimal{} = d}) do
    Decimal.compare(d, Decimal.new("0.5")) != :eq
  end

  defp full_day_leave?(%LeaveRequest{}), do: true
  defp full_day_leave?(_), do: false

  # "Casual Leave" / "Other Leave" / fallback "Leave". Same shape as
  # Payroll.LeaveReminder.leave_type_label/1 — kept local so the
  # snapshot module doesn't depend on the reminder module for trivia.
  defp leave_type_label(%{name: name}) when is_binary(name) and name != "" do
    if String.ends_with?(String.downcase(name), "leave"), do: name, else: name <> " Leave"
  end

  defp leave_type_label(%{code: code}) when is_binary(code) and code != "", do: code
  defp leave_type_label(_), do: "Leave"

  # True iff check_out_at is set AND strictly after check_in_at.
  # Anything else (nil, equal, before) is treated as "no valid
  # check-out" — see comment in build_check_out_message/4.
  defp valid_checkout?(%AttendanceLog{check_in_at: %DateTime{} = ci, check_out_at: %DateTime{} = co}) do
    DateTime.compare(co, ci) == :gt
  end

  defp valid_checkout?(_), do: false

  # True iff this is a GENUINE selfie tap-out: a valid check-out AND a
  # check-out selfie on file. The auto-checkout cron stamps a check_out_at
  # (18:00) but never a selfie, so an auto-closed "forgot to tap out" row
  # fails this and is routed to the assumed-time bucket for tech/ops.
  defp real_tap_out?(%AttendanceLog{check_out_selfie_path: p} = log)
       when is_binary(p) and p != "",
       do: valid_checkout?(log)

  defp real_tap_out?(_), do: false

  # Convert UTC DateTime to IST and format as "h:mm AM/PM".
  defp format_ist_time(%DateTime{} = utc) do
    ist = DateTime.add(utc, 19_800, :second)
    hour = ist.hour
    minute = ist.minute
    {h12, period} = cond do
      hour == 0 -> {12, "AM"}
      hour < 12 -> {hour, "AM"}
      hour == 12 -> {12, "PM"}
      true -> {hour - 12, "PM"}
    end

    "#{h12}:#{String.pad_leading(Integer.to_string(minute), 2, "0")} #{period}"
  end

  defp format_ist_time(_), do: "—"

  # "8h 25m" from two UTC DateTimes (or "—" if check-out missing)
  defp format_hours(%DateTime{} = in_at, %DateTime{} = out_at) do
    secs = DateTime.diff(out_at, in_at, :second)

    if secs <= 0 do
      "—"
    else
      h = div(secs, 3600)
      m = div(rem(secs, 3600), 60)
      cond do
        h == 0 -> "#{m}m"
        m == 0 -> "#{h}h"
        true -> "#{h}h #{m}m"
      end
    end
  end

  defp format_hours(_, _), do: "—"

  # "19 May 2026 (Tue)"
  defp format_date_human(%Date{} = d) do
    months = ~w(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)
    days = ~w(Mon Tue Wed Thu Fri Sat Sun)
    month_label = Enum.at(months, d.month - 1)
    dow = Date.day_of_week(d)
    day_label = Enum.at(days, dow - 1)
    "#{d.day} #{month_label} #{d.year} (#{day_label})"
  end
end
