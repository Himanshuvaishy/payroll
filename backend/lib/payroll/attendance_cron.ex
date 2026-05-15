defmodule Payroll.AttendanceCron do
  @moduledoc """
  End-of-day attendance closer.

  Run from system cron once a day (typically 18:29 UTC = 23:59 IST).
  For every active employee in every active company, if the given date
  has no `attendance_log` AND no approved/pending `leave_request`
  covering it, we synthesise:

    * an attendance_log row with `review_status = "absent"` and
      `late_reason = "Auto-marked: no check-in, no leave"`
    * a leave_request row with `status = "approved"`, leave_type CL,
      `days = 1`, and **`lop_days = 0`** so the next pay run treats
      it as a paid absence (no salary deduction). Divya explicitly
      asked for this — we surface the gap but don't penalise.

  Sundays and company holidays are skipped.

  Idempotent: re-running for the same date is safe; we check for an
  existing log / leave before inserting.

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
  alias Payroll.Attendance.{AttendanceLog, LeaveRequest, LeaveType, Holiday}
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
    cond do
      Date.day_of_week(date) == 7 ->
        Logger.info("[AttendanceCron] #{date} is Sunday — skipping")
        :skipped_sunday

      true ->
        companies = Repo.all(from c in Company, where: c.active == true)

        results =
          Enum.map(companies, fn company ->
            close_day_for_company(company, date)
          end)

        total = Enum.sum(Enum.map(results, fn {_, n} -> n end))
        Logger.info("[AttendanceCron] #{date} closed — auto-marked #{total} absences across #{length(companies)} companies")
        {:ok, total}
    end
  end

  defp close_day_for_company(%Company{} = company, %Date{} = date) do
    # Skip if this is a company holiday
    holiday? =
      Repo.exists?(
        from h in Holiday,
          where: h.company_id == ^company.id and h.date == ^date
      )

    cond do
      holiday? ->
        Logger.info("[AttendanceCron] #{date} is a holiday at #{company.name} — skipping")
        {company.id, 0}

      true ->
        # Find active employees who joined on/before this date AND
        # have no log AND no non-rejected leave covering the date.
        employees =
          Repo.all(
            from e in Employee,
              left_join: al in AttendanceLog,
                on: al.employee_id == e.id and al.work_date == ^date,
              left_join: lr in LeaveRequest,
                on:
                  lr.employee_id == e.id and lr.start_date <= ^date and
                    lr.end_date >= ^date and lr.status in ["approved", "pending"],
              where:
                e.company_id == ^company.id and e.status == "active" and
                  not is_nil(e.date_of_joining) and e.date_of_joining <= ^date and
                  is_nil(al.id) and is_nil(lr.id),
              distinct: e.id,
              select: e
          )

        cl_type = Repo.get_by(LeaveType, company_id: company.id, code: "CL")

        if cl_type == nil do
          Logger.warning(
            "[AttendanceCron] #{company.name}: no Casual Leave type configured — " <>
              "will only create attendance_log rows, not leave_request rows"
          )
        end

        marked =
          Enum.count(employees, fn emp ->
            mark_absent_auto(emp, date, cl_type) == :ok
          end)

        Logger.info("[AttendanceCron] #{company.name}: auto-marked #{marked}/#{length(employees)} employees absent for #{date}")
        {company.id, marked}
    end
  end

  # Idempotent insert: skip if a real check-in OR an active leave already
  # covers the date. A rejected/cancelled leave does NOT block — those
  # are decisions that *closed* a request, not active coverage.
  defp mark_absent_auto(%Employee{} = emp, %Date{} = date, cl_type) do
    # 1) attendance_log row — synthetic check_in_at at 04:00 UTC = 09:30 IST
    #    purely so ordering / display has something to anchor to. We bypass
    #    check_in_changeset because that validates selfie + GPS coords as
    #    required (which a system-marked absence obviously lacks). Using
    #    Ecto.Changeset.change/2 lets us insert with just the fields we
    #    actually have.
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

    # 2) leave_request row — only if a Casual Leave type exists for this
    #    company. lop_days = 0 → no salary deduction. We only skip when
    #    an *active* leave (approved or pending) already covers the date;
    #    rejected/cancelled requests don't count as coverage.
    if cl_type do
      active_leave_existed? =
        Repo.exists?(
          from r in LeaveRequest,
            where:
              r.employee_id == ^emp.id and r.start_date == ^date and
                r.end_date == ^date and r.status in ["approved", "pending"]
        )

      if not active_leave_existed? do
        %LeaveRequest{}
        |> LeaveRequest.changeset(%{
          "employee_id" => emp.id,
          "leave_type_id" => cl_type.id,
          "start_date" => date,
          "end_date" => date,
          "days" => Decimal.new(1),
          "lop_days" => Decimal.new(0),
          "status" => "approved",
          "reason" => "Auto-marked: no check-in, no leave"
        })
        |> Repo.insert()
      end
    end

    :ok
  end
end
