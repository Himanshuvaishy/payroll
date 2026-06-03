defmodule Payroll.AttendanceCron do
  @moduledoc """
  End-of-day attendance closer.

  Run from system cron once a day (typically 18:29 UTC = 23:59 IST).
  For every active employee in every active company, if the given date
  has no `attendance_log` AND no approved/pending `leave_request`
  covering it, we synthesise:

    * an attendance_log row with `review_status = "absent"` and
      `late_reason = "Auto-marked: no check-in, no leave"`

  We deliberately do NOT create a leave_request row anymore. Until
  2026-05-18 we used to auto-create an approved zero-LOP casual leave
  to keep employees from being penalised for forgotten check-ins, but
  that made no-show days look like properly-approved leaves in the
  admin's history and bypassed the approval queue entirely. Today
  unannounced no-shows show as ABSENT on the calendar; admins can
  still convert specific days into leave via the "Mark leave for
  employee" form (paid or LOP, their call).

  Sundays and company holidays are skipped.

  Idempotent: re-running for the same date is safe; we check for an
  existing log before inserting.

  Invoke from the release shell:
      /opt/payroll/backend/_build/prod/rel/payroll/bin/payroll \
          eval 'Payroll.AttendanceCron.close_day()'

  Optional argument is an ISO date string for backfilling:
      payroll eval 'Payroll.AttendanceCron.close_day("2026-05-10")'
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.HR.Employee
  alias Payroll.Accounts.Company
  # LeaveRequest is read-only here (we exclude employees who have an
  # active leave covering the date). The cron no longer *creates*
  # leave_request rows — see @moduledoc — but we still need to query
  # the table to decide who's actually a no-show.
  alias Payroll.Attendance.{AttendanceLog, LeaveRequest, Holiday}
  require Logger

  @doc """
  Close attendance for `date` (defaults to today in UTC, which equals
  the IST date when this cron is scheduled for 18:29 UTC).
  """
  def close_day(date \\ nil)

  def close_day(nil), do: close_day(Date.utc_today())

  def close_day(date) when is_binary(date) do
    case Date.from_iso8601(date) do
      {:ok, d} -> close_day(d)
      {:error, reason} -> {:error, reason}
    end
  end

  def close_day(%Date{} = date) do
    # Note: weekly-off is per-company now (default Sun). The skip
    # decision moved INTO close_day_for_company so a Mon-Fri company
    # doesn't have its Saturday closing skipped just because another
    # company in the system has Sat off.
    companies = Repo.all(from c in Company, where: c.active == true)

    results =
      Enum.map(companies, fn company ->
        close_day_for_company(company, date)
      end)

    total = Enum.sum(Enum.map(results, fn {_, n} -> n end))
    Logger.info("[AttendanceCron] #{date} closed — auto-marked #{total} absences across #{length(companies)} companies")
    {:ok, total}
  end

  defp close_day_for_company(%Company{} = company, %Date{} = date) do
    # Skip if this is a weekly off for THIS company or a company holiday
    holiday? =
      Repo.exists?(
        from h in Holiday,
          where: h.company_id == ^company.id and h.date == ^date
      )

    cond do
      Payroll.Accounts.Company.weekly_off?(company, date) ->
        Logger.info("[AttendanceCron] #{date} is a weekly off at #{company.name} — skipping")
        {company.id, 0}

      holiday? ->
        Logger.info("[AttendanceCron] #{date} is a holiday at #{company.name} — skipping")
        {company.id, 0}

      true ->
        # Find active employees who joined on/before this date AND
        # have no log AND no non-rejected leave covering the date.
        # Owners (role="owner") are excluded — they're admin observers,
        # not staff, and shouldn't be auto-marked absent. See the
        # parallel filter in Attendance.daily_roll_call/2.
        #
        # Kiosk-mode users are also excluded (added 2026-06-03) — the
        # shared restaurant phones never check themselves in, so
        # without this filter the cron would auto-mark every kiosk
        # phone absent every day, polluting the attendance DB.
        employees =
          Repo.all(
            from e in Employee,
              join: u in Payroll.Accounts.User,
                on: u.id == e.user_id,
              join: m in Payroll.Accounts.Membership,
                on: m.user_id == e.user_id and m.company_id == ^company.id,
              left_join: al in AttendanceLog,
                on: al.employee_id == e.id and al.work_date == ^date,
              left_join: lr in LeaveRequest,
                on:
                  lr.employee_id == e.id and lr.start_date <= ^date and
                    lr.end_date >= ^date and lr.status in ["approved", "pending"],
              where:
                e.company_id == ^company.id and e.status == "active" and
                  not is_nil(e.date_of_joining) and e.date_of_joining <= ^date and
                  m.role != "owner" and m.active == true and
                  (is_nil(u.kiosk_mode) or u.kiosk_mode == false) and
                  is_nil(al.id) and is_nil(lr.id),
              distinct: e.id,
              select: e
          )

        marked =
          Enum.count(employees, fn emp ->
            mark_absent_auto(emp, date) == :ok
          end)

        Logger.info("[AttendanceCron] #{company.name}: auto-marked #{marked}/#{length(employees)} employees absent for #{date}")
        {company.id, marked}
    end
  end

  @doc """
  Send a "needs your attention" alert to each company's admins for every
  attendance_log that:

    * has `review_status = "pending"` (late check-in awaiting decision)
    * was inserted more than 5 hours ago
    * has not yet been alerted (`alert_sent_at IS NULL`)
    * has a real `late_reason` (not an "Auto-marked:" synthetic row)

  After dispatching the notification, sets `alert_sent_at = now()` so
  the next cron tick won't re-ping the same admin about the same row.
  Each row gets exactly one nudge. Once admin acts the row leaves
  "pending" entirely and never re-qualifies.

  Designed to be called every 30 minutes (see systemd timer
  `payroll-late-alert.timer`). Multi-tenant safe: groups by company so
  only that company's owners/admins receive the message.

  Invoke directly:
      payroll eval 'Payroll.AttendanceCron.alert_stale_late_check_ins()'
  """
  def alert_stale_late_check_ins() do
    cutoff =
      DateTime.utc_now()
      |> DateTime.add(-5 * 3600, :second)
      |> DateTime.truncate(:second)

    rows =
      from(l in AttendanceLog,
        join: e in Employee,
        on: e.id == l.employee_id,
        left_join: u in Payroll.Accounts.User,
        on: u.id == e.user_id,
        where:
          l.review_status == "pending" and
            l.inserted_at <= ^cutoff and
            is_nil(l.alert_sent_at) and
            not is_nil(l.late_reason) and l.late_reason != "" and
            not like(l.late_reason, "Auto-marked%"),
        select: %{
          log: l,
          company_id: e.company_id,
          employee_id: e.id,
          employee_name: u.name,
          employee_code: e.employee_code
        }
      )
      |> Repo.all()

    Enum.each(rows, fn r ->
      hours_pending =
        DateTime.diff(DateTime.utc_now(), r.log.inserted_at, :second)
        |> div(3600)

      Payroll.Notifications.late_check_in_needs_attention(r.company_id, %{
        log_id: r.log.id,
        employee_id: r.employee_id,
        employee_name: r.employee_name,
        employee_code: r.employee_code,
        work_date: r.log.work_date,
        late_reason: r.log.late_reason,
        check_in_at: r.log.check_in_at,
        hours_pending: hours_pending
      })

      r.log
      |> Ecto.Changeset.change(%{
        alert_sent_at: DateTime.utc_now() |> DateTime.truncate(:second)
      })
      |> Repo.update()
    end)

    Logger.info("[AttendanceCron] alerted admins about #{length(rows)} stale late check-ins")
    {:ok, length(rows)}
  end

  # Idempotent insert: skip if a real check-in already covers the
  # date. We only create the attendance_log row now — no synthetic
  # leave_request anymore (see @moduledoc).
  defp mark_absent_auto(%Employee{} = emp, %Date{} = date) do
    # attendance_log row — synthetic check_in_at at 04:00 UTC = 09:30 IST
    # purely so ordering / display has something to anchor to. We bypass
    # check_in_changeset because that validates selfie + GPS coords as
    # required (which a system-marked absence obviously lacks). Using
    # Ecto.Changeset.change/2 lets us insert with just the fields we
    # actually have.
    log_existed? =
      Repo.exists?(
        from a in AttendanceLog,
          where: a.employee_id == ^emp.id and a.work_date == ^date
      )

    if not log_existed? do
      check_in =
        NaiveDateTime.new!(date, ~T[04:00:00])
        |> DateTime.from_naive!("Etc/UTC")
        |> DateTime.truncate(:second)

      Ecto.Changeset.change(%AttendanceLog{}, %{
        employee_id: emp.id,
        check_in_at: check_in,
        work_date: date,
        review_status: "absent",
        late_reason: "Auto-marked: no check-in, no leave"
      })
      |> Repo.insert()
    end

    :ok
  end
end
