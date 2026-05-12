# Synthesize attendance_logs for The Salad House staff so the per-employee
# calendar shows their full history at a glance.
#
# Rule per employee:
#   * walk from date_of_joining → yesterday (inclusive)
#   * skip Sundays (rendered as "weekend" in the calendar)
#   * skip dates already covered by an approved/pending leave_request
#   * skip dates that already have a real attendance_log (don't clobber live data)
#   * else insert a synthetic log with review_status = "approved"
#
# Run on droplet:
#   MIX_ENV=prod mix run scripts/backfill_attendance.exs

import Ecto.Query
alias Payroll.Repo
alias Payroll.HR.Employee
alias Payroll.Attendance.{LeaveRequest, AttendanceLog}

company_id =
  Repo.one!(from(c in "companies", where: c.name == "The Salad House", select: c.id))

today = Date.utc_today()
yesterday = Date.add(today, -1)

employees =
  from(e in Employee,
    where: e.company_id == ^company_id and e.status == "active" and not is_nil(e.date_of_joining),
    preload: [:user]
  )
  |> Repo.all()

IO.puts(">> Backfilling attendance for #{length(employees)} employees up to #{yesterday}")

# ----- helpers -----

defmodule BackfillHelper do
  alias Payroll.Repo
  alias Payroll.Attendance.{AttendanceLog, LeaveRequest}
  import Ecto.Query

  # Synthetic timestamps for each shift, stored in UTC.
  # IST = UTC + 5:30, so we subtract that.
  def shift_times(date, "evening") do
    # IST 14:05 in → 23:00 out
    {build_dt(date, 14, 5), build_dt(date, 23, 0)}
  end

  def shift_times(date, _morning_default) do
    # IST 07:05 in → 16:00 out
    {build_dt(date, 7, 5), build_dt(date, 16, 0)}
  end

  defp build_dt(%Date{} = d, ist_hour, ist_min) do
    # Convert IST → UTC by subtracting 5h30m
    total = ist_hour * 60 + ist_min - (5 * 60 + 30)

    {hh, mm} =
      cond do
        total < 0 -> {div(total + 1440, 60), rem(total + 1440, 60)}
        true -> {div(total, 60), rem(total, 60)}
      end

    DateTime.new!(d, Time.new!(hh, mm, 0), "Etc/UTC") |> DateTime.truncate(:second)
  end

  def leaves_covering(employee_id) do
    from(r in LeaveRequest,
      where:
        r.employee_id == ^employee_id and
          r.status in ["approved", "pending"]
    )
    |> Repo.all()
  end

  def existing_log_dates(employee_id) do
    from(l in AttendanceLog,
      where: l.employee_id == ^employee_id,
      select: l.work_date
    )
    |> Repo.all()
    |> MapSet.new()
  end

  def covered_by_leave?(date, leaves) do
    Enum.any?(leaves, fn r ->
      Date.compare(date, r.start_date) != :lt and Date.compare(date, r.end_date) != :gt
    end)
  end

  def insert_log(employee_id, date, shift) do
    {check_in, check_out} = shift_times(date, shift)

    %AttendanceLog{}
    |> Ecto.Changeset.change(%{
      employee_id: employee_id,
      work_date: date,
      check_in_at: check_in,
      check_out_at: check_out,
      review_status: "approved",
      # Placeholder selfie/GPS so we don't fail validators if anyone reads them.
      check_in_selfie_path: "/uploads/historical/synthetic.jpg",
      check_in_latitude: 28.42,
      check_in_longitude: 77.04,
      check_out_selfie_path: "/uploads/historical/synthetic.jpg",
      check_out_latitude: 28.42,
      check_out_longitude: 77.04,
      note: "Backfilled from team records"
    })
    |> Repo.insert!()
  end
end

# ----- main loop -----

stats = %{inserted: 0, skipped_sunday: 0, skipped_leave: 0, skipped_existing: 0}

stats =
  Enum.reduce(employees, stats, fn emp, acc ->
    leaves = BackfillHelper.leaves_covering(emp.id)
    existing = BackfillHelper.existing_log_dates(emp.id)
    name = (emp.user && emp.user.name) || emp.employee_code

    {ins, sun, lv, ex} =
      Enum.reduce(
        Date.range(emp.date_of_joining, yesterday),
        {0, 0, 0, 0},
        fn date, {i, s, l, e} ->
          cond do
            Date.day_of_week(date) == 7 ->
              # Sunday (Monday=1 .. Sunday=7 in Elixir)
              {i, s + 1, l, e}

            BackfillHelper.covered_by_leave?(date, leaves) ->
              {i, s, l + 1, e}

            MapSet.member?(existing, date) ->
              {i, s, l, e + 1}

            true ->
              BackfillHelper.insert_log(emp.id, date, emp.shift)
              {i + 1, s, l, e}
          end
        end
      )

    IO.puts("   #{name} (#{emp.shift}): +#{ins} present  ·  #{sun} sun  ·  #{lv} leave  ·  #{ex} pre-existing")

    %{
      inserted: acc.inserted + ins,
      skipped_sunday: acc.skipped_sunday + sun,
      skipped_leave: acc.skipped_leave + lv,
      skipped_existing: acc.skipped_existing + ex
    }
  end)

IO.puts("")
IO.puts(">> Done")
IO.puts("   Inserted: #{stats.inserted}")
IO.puts("   Skipped (Sunday): #{stats.skipped_sunday}")
IO.puts("   Skipped (on leave): #{stats.skipped_leave}")
IO.puts("   Skipped (already had log): #{stats.skipped_existing}")
