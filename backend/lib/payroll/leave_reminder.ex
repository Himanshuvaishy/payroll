defmodule Payroll.LeaveReminder do
  @moduledoc """
  Nightly "heads-up — these people are off tomorrow" digest.

  Runs once a day (19:00 IST = 13:30 UTC) via the systemd timer
  `payroll-leave-reminder.timer`. Queries every approved leave whose
  `start_date` equals tomorrow (IST) and which hasn't been mentioned
  in a previous digest, builds a per-company digest message, and
  fans it out to owners + admins via
  `Payroll.Notifications.leave_eve_reminder/2` (in-app + WhatsApp/SMS
  via the existing Twilio rail).

  Idempotent: each leave gets a single stamp in
  `leave_requests.eve_reminder_sent_at` the first time it's
  surfaced, so reruns of the timer (or manual reruns from rpc)
  never double-ping admins.

  Invoke from the release shell:

      payroll rpc 'Payroll.LeaveReminder.notify_tomorrow_starters()'

  Or preview without sending or stamping:

      payroll rpc 'Payroll.LeaveReminder.preview()'
      payroll rpc 'Payroll.LeaveReminder.preview(~D[2026-06-07])'
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Accounts.Company
  alias Payroll.Attendance.LeaveRequest
  alias Payroll.Notifications
  require Logger

  @ist_offset_seconds 19_800

  # ---------- Public entry points ----------

  @doc """
  Cron entry point. Iterates every active company, looks for
  approved leaves starting tomorrow, sends one grouped digest per
  company that has at least one starter, stamps each surfaced leave.
  """
  def notify_tomorrow_starters do
    target_date = Date.add(ist_today(), 1)

    companies = Repo.all(from c in Company, where: c.active == true)

    Enum.each(companies, fn company ->
      maybe_send_for_company(company, target_date)
    end)

    :ok
  end

  @doc """
  Morning cron entry point (07:00 IST). Iterates every active company,
  finds approved leaves where today is within `[start_date, end_date]`,
  sends one grouped digest per company that has at least one absentee.
  Idempotent per-day via `last_morning_reminder_date` — re-runs on the
  same day skip already-reminded leaves.
  """
  def notify_today_active do
    today = ist_today()
    companies = Repo.all(from c in Company, where: c.active == true)

    Enum.each(companies, fn company ->
      maybe_send_morning_for_company(company, today)
    end)

    :ok
  end

  @doc """
  Build the digest message that WOULD fire for the given date (defaults
  to tomorrow IST), print it, and return the {title, body} for each
  company that has starters. Does NOT touch Notifications, Twilio, or
  the eve_reminder_sent_at stamp. Use this to sanity-check formatting
  before letting the cron loose.
  """
  def preview(target_date \\ nil) do
    target_date = target_date || Date.add(ist_today(), 1)

    companies = Repo.all(from c in Company, where: c.active == true)

    Enum.flat_map(companies, fn company ->
      case starters_for(company.id, target_date) do
        [] ->
          IO.puts("[LeaveReminder.preview] #{company.name}: no starters on #{target_date}")
          []

        starters ->
          {title, body} = build_message(target_date, starters)
          IO.puts("\n===== #{company.name} · #{title} =====\n#{body}\n=================================\n")
          [{company.id, title, body}]
      end
    end)
  end

  # ---------- Orchestration ----------

  defp maybe_send_for_company(%Company{} = company, %Date{} = target_date) do
    case starters_for(company.id, target_date) do
      [] ->
        Logger.info(
          "[LeaveReminder] #{company.name}: no leaves start on #{target_date}"
        )

        :skipped_empty

      starters ->
        {title, body} = build_message(target_date, starters)

        data = %{
          "work_date" => to_string(target_date),
          "leave_ids" => Enum.map(starters, & &1.id),
          "kind" => "leave_eve_reminder",
          "link" => "/admin/approvals"
        }

        Notifications.leave_eve_reminder(company.id, %{
          title: title,
          body: body,
          data: data
        })

        stamp_starters(starters)

        Logger.info(
          "[LeaveReminder] #{company.name}: pinged #{length(starters)} starter(s) for #{target_date}"
        )

        :ok
    end
  end

  defp maybe_send_morning_for_company(%Company{} = company, %Date{} = today) do
    case morning_active_for(company.id, today) do
      [] ->
        Logger.info(
          "[LeaveReminder] #{company.name}: nobody on leave today (#{today})"
        )

        :skipped_empty

      leaves ->
        {title, body} = build_morning_message(today, leaves)

        data = %{
          "work_date" => to_string(today),
          "leave_ids" => Enum.map(leaves, & &1.id),
          "kind" => "leave_today_reminder",
          "link" => "/admin/attendance"
        }

        Notifications.leave_eve_reminder(company.id, %{
          title: title,
          body: body,
          data: data
        })

        stamp_morning(leaves, today)

        Logger.info(
          "[LeaveReminder] #{company.name}: pinged #{length(leaves)} on-leave-today (#{today})"
        )

        :ok
    end
  end

  defp morning_active_for(company_id, %Date{} = today) do
    from(r in LeaveRequest,
      join: e in Payroll.HR.Employee,
      on: r.employee_id == e.id,
      left_join: u in Payroll.Accounts.User,
      on: u.id == e.user_id,
      where:
        e.company_id == ^company_id and
          r.status == "approved" and
          r.start_date <= ^today and
          r.end_date >= ^today and
          (is_nil(r.last_morning_reminder_date) or r.last_morning_reminder_date != ^today),
      preload: [employee: {e, user: u}, leave_type: []],
      order_by: [
        asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
      ]
    )
    |> Repo.all()
  end

  defp stamp_morning(leaves, %Date{} = today) do
    ids = Enum.map(leaves, & &1.id)

    from(r in LeaveRequest, where: r.id in ^ids)
    |> Repo.update_all(set: [last_morning_reminder_date: today])
  end

  defp build_morning_message(%Date{} = today, [single]) do
    name = emp_name(single)
    type = leave_type_label(single.leave_type)
    title = "📋 On leave today: #{name}"

    days_phrase =
      cond do
        Date.compare(single.start_date, today) == :eq and
            Date.compare(single.start_date, single.end_date) == :eq ->
          "1 day off"

        Date.compare(single.start_date, today) == :eq ->
          "Day 1 of #{days_label(single)}, until #{format_date_human(single.end_date)}"

        true ->
          day_num = Date.diff(today, single.start_date) + 1
          total = Date.diff(single.end_date, single.start_date) + 1

          "Day #{day_num} of #{total}, until #{format_date_human(single.end_date)}"
      end

    body =
      "#{name} (#{single.employee && single.employee.employee_code || "—"}) is on " <>
        "#{type} today (#{format_date_human(today)}) — #{days_phrase}." <>
        case clean_reason(single.reason) do
          nil -> ""
          reason -> "\n\nReason: #{reason}"
        end

    {title, body}
  end

  defp build_morning_message(%Date{} = today, leaves) do
    title = "📋 #{length(leaves)} on leave today · #{format_date_human(today)}"

    bullets =
      leaves
      |> Enum.map(fn r ->
        progress =
          cond do
            Date.compare(r.start_date, today) == :eq and
                Date.compare(r.start_date, r.end_date) == :eq ->
              ""

            Date.compare(r.start_date, today) == :eq ->
              " · day 1 of #{days_label(r)}"

            true ->
              day_num = Date.diff(today, r.start_date) + 1
              total = Date.diff(r.end_date, r.start_date) + 1
              " · day #{day_num} of #{total}"
          end

        head = " • #{emp_name(r)} — #{leave_type_label(r.leave_type)}#{progress}"

        case clean_reason(r.reason) do
          nil -> head
          reason -> head <> " · " <> reason
        end
      end)
      |> Enum.join("\n")

    {title, bullets}
  end

  # ---------- Query ----------

  defp starters_for(company_id, %Date{} = target_date) do
    from(r in LeaveRequest,
      join: e in Payroll.HR.Employee,
      on: r.employee_id == e.id,
      left_join: u in Payroll.Accounts.User,
      on: u.id == e.user_id,
      where:
        e.company_id == ^company_id and
          r.status == "approved" and
          r.start_date == ^target_date and
          is_nil(r.eve_reminder_sent_at),
      preload: [employee: {e, user: u}, leave_type: []],
      order_by: [
        asc: fragment("lower(coalesce(?, ?))", u.name, e.employee_code)
      ]
    )
    |> Repo.all()
  end

  defp stamp_starters(starters) do
    ids = Enum.map(starters, & &1.id)
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    from(r in LeaveRequest, where: r.id in ^ids)
    |> Repo.update_all(set: [eve_reminder_sent_at: now])
  end

  # ---------- Message formatting ----------

  defp build_message(%Date{} = target_date, [single]) do
    name = emp_name(single)
    type = leave_type_label(single.leave_type)
    title = "🌴 Tomorrow off: #{name}"

    body =
      [
        line_for(single, target_date),
        reason_line(single)
      ]
      |> Enum.reject(&is_nil/1)
      |> Enum.join("\n\n")

    _ = type
    {title, body}
  end

  defp build_message(%Date{} = target_date, starters) do
    title = "🌴 #{length(starters)} employees off tomorrow · #{format_date_human(target_date)}"

    bullets =
      starters
      |> Enum.map(fn r ->
        head =
          " • #{emp_name(r)} — #{leave_type_label(r.leave_type)} (#{days_label(r)})" <>
            multi_day_suffix(r, target_date)

        case clean_reason(r.reason) do
          nil -> head
          reason -> head <> " · " <> reason
        end
      end)
      |> Enum.join("\n")

    {title, bullets}
  end

  defp line_for(r, target_date) do
    name = emp_name(r)
    code = r.employee && r.employee.employee_code
    type = leave_type_label(r.leave_type)

    days_phrase =
      cond do
        is_half_day?(r) -> "(half day)"
        Date.compare(r.start_date, r.end_date) == :eq -> "— 1 day off"
        true -> "— #{days_label(r)}, until #{format_date_human(r.end_date)}"
      end

    code_suffix = if code && code != "", do: " (#{code})", else: ""

    "#{name}#{code_suffix} is on #{type} tomorrow (#{format_date_human(target_date)}) #{days_phrase}."
  end

  defp reason_line(%LeaveRequest{} = r) do
    case clean_reason(r.reason) do
      nil -> nil
      reason -> "Reason: #{reason}"
    end
  end

  defp multi_day_suffix(%LeaveRequest{} = r, target_date) do
    if Date.compare(r.start_date, r.end_date) == :eq do
      ""
    else
      ", until #{format_date_human(r.end_date)}" <>
        if Date.compare(r.start_date, target_date) == :eq, do: "", else: " (starts #{format_date_human(r.start_date)})"
    end
  end

  defp days_label(%LeaveRequest{days: nil}), do: "—"

  defp days_label(%LeaveRequest{days: %Decimal{} = d}) do
    cond do
      Decimal.compare(d, Decimal.new("0.5")) == :eq -> "0.5 day"
      Decimal.compare(d, Decimal.new(1)) == :eq -> "1 day"
      true -> "#{Decimal.to_string(d, :normal)} days"
    end
  end

  defp is_half_day?(%LeaveRequest{days: %Decimal{} = d}),
    do: Decimal.compare(d, Decimal.new("0.5")) == :eq

  defp is_half_day?(_), do: false

  defp emp_name(%LeaveRequest{employee: emp}) when not is_nil(emp) do
    (emp.user && emp.user.name) || emp.employee_code || "Employee ##{emp.id}"
  end

  defp emp_name(_), do: "Someone"

  # Always render with " Leave" suffix so the sentence reads
  # "...is on Casual Leave tomorrow" rather than "...is on Casual
  # tomorrow". If the type's name already ends in Leave (Casual
  # Leave, Sick Leave, etc.), don't double it.
  defp leave_type_label(%{name: name}) when is_binary(name) and name != "" do
    if String.ends_with?(String.downcase(name), "leave"), do: name, else: name <> " Leave"
  end

  defp leave_type_label(%{code: code}) when is_binary(code) and code != "", do: code
  defp leave_type_label(_), do: "Leave"

  defp clean_reason(nil), do: nil
  defp clean_reason(""), do: nil

  defp clean_reason(s) when is_binary(s) do
    trimmed = String.trim(s)
    cond do
      trimmed == "" -> nil
      # Auto-marked rows aren't real leaves the employee filed —
      # those came from admin marking someone absent. Skip them in
      # the digest body.
      String.starts_with?(trimmed, "Auto-marked") -> nil
      true -> trimmed
    end
  end

  defp ist_today do
    DateTime.utc_now()
    |> DateTime.add(@ist_offset_seconds, :second)
    |> DateTime.to_date()
  end

  # "6 Jun 2026, Sat" — comma form so callers can wrap the whole
  # thing in their own parens without producing nested ((…)).
  defp format_date_human(%Date{} = d) do
    months = ~w(Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec)
    days = ~w(Mon Tue Wed Thu Fri Sat Sun)
    month_label = Enum.at(months, d.month - 1)
    dow = Date.day_of_week(d)
    day_label = Enum.at(days, dow - 1)
    "#{d.day} #{month_label} #{d.year}, #{day_label}"
  end
end
