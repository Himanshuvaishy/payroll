defmodule Payroll.Notifications do
  @moduledoc """
  In-app notifications + WhatsApp/SMS push for important events
  (new leave requests, approvals, etc).
  """

  import Ecto.Query
  require Logger

  alias Payroll.Repo
  alias Payroll.Notifications.{Notification, DeviceToken, FCM}
  alias Payroll.Accounts.{Membership, User}

  # ----- Public helpers -----

  @doc """
  Create an in-app notification for a SINGLE user and fire the matching
  FCM push, reusing the same insert+push path as every other in-app
  notification. Used for employee-facing messages (e.g. birthday
  greetings) where the recipient is one specific user, not the admin
  fan-out. Returns `{:ok, %Notification{}}` or `{:error, changeset}`.
  """
  def notify_user(user_id, company_id, type, title, body, data \\ %{})
      when is_integer(user_id) do
    create_notification(%{
      user_id: user_id,
      company_id: company_id,
      type: type,
      title: title,
      body: body,
      data: data
    })
  end

  @doc """
  Notify every admin/HR of a company that an employee applied for leave.
  """
  def leave_applied(company_id, %{
        leave_request_id: req_id,
        employee_name: employee_name,
        leave_type_name: lt_name,
        start_date: sd,
        end_date: ed,
        days: days,
        reason: reason
      } = args) do
    employee_id = args[:employee_id]
    title = "Leave request from #{employee_name}"

    body =
      "#{employee_name} applied for #{lt_name} from #{sd} to #{ed} " <>
        "(#{days} day(s))." <> if(reason && reason != "", do: " Reason: #{reason}", else: "")

    # Link the in-app notification to the employee detail page so admin can
    # tap straight into approve/reject + full history.
    link = if employee_id, do: "/admin/employees/#{employee_id}", else: nil

    data =
      %{
        "leave_request_id" => req_id,
        "employee_id" => employee_id,
        "employee_name" => employee_name,
        "leave_type" => lt_name,
        "start_date" => to_string(sd),
        "end_date" => to_string(ed),
        "days" => to_string(days),
        "reason" => reason || "",
        "link" => link
      }
      |> Enum.reject(fn {_, v} -> is_nil(v) end)
      |> Map.new()

    notify_admins(company_id, "leave_request_created", title, body, data, link)
  end

  @doc """
  Urgent variant of `leave_applied/2` for Emergency Leave. Same fan-out
  (every admin/owner of the company) but:

    * 🚨 prefix in title + body so it's unmissable
    * SMS path is direct via `Payroll.SMS.Twilio.send` (bypasses
      NOTIFY_PREFERENCE) — same reasoning as OTPs: too important to
      lose to a whatsapp_only flag
    * No dedupe window — every emergency rings the bell every time
  """
  def emergency_leave_applied(company_id, %{
        leave_request_id: req_id,
        employee_id: emp_id,
        employee_name: employee_name,
        start_date: sd,
        end_date: ed,
        days: days,
        reason: reason
      }) do
    title = "🚨 EMERGENCY LEAVE — #{employee_name}"

    body =
      "#{employee_name} filed an emergency leave for #{sd}" <>
        if(Date.compare(sd, ed) == :eq, do: "", else: " → #{ed}") <>
        " (#{days} day(s))." <>
        if(reason && reason != "", do: " Reason: #{reason}", else: "")

    link = "/admin/employees/#{emp_id}"

    data = %{
      "leave_request_id" => req_id,
      "employee_id" => emp_id,
      "employee_name" => employee_name,
      "start_date" => to_string(sd),
      "end_date" => to_string(ed),
      "days" => to_string(days),
      "reason" => reason || "",
      "urgent" => "true",
      "link" => link
    }

    # In-app fan-out for the bell + admin dashboard
    notify_admins(company_id, "emergency_leave_applied", title, body, data, link)

    # Force-direct SMS to every admin so they get pinged even if
    # NOTIFY_PREFERENCE=whatsapp_only or the WhatsApp template
    # silently fails (Twilio Sandbox sometimes returns OK without
    # delivering). Same defence as the OTP path.
    sms_url = "https://payroll.amigo.gg" <> link
    sms_body = "#{title}: #{body} #{sms_url}"

    admin_users =
      from(m in Membership,
        join: u in User,
        on: m.user_id == u.id,
        where: m.company_id == ^company_id and m.active == true and m.role in ["owner", "admin"],
        select: u
      )
      |> Repo.all()

    Enum.each(admin_users, fn user ->
      if user.phone do
        try do
          Payroll.SMS.Twilio.send(user.phone, sms_body)
        rescue
          e ->
            Logger.error("[emergency_leave_applied] SMS to #{user.phone} failed: #{inspect(e)}")
        end
      end
    end)

    :ok
  end

  @doc """
  Notify the employee that their leave was approved/rejected.
  """
  def leave_status_changed(employee_user_id, company_id, status, details) when is_integer(employee_user_id) do
    %{leave_type_name: lt, start_date: sd, end_date: ed, days: days, lop_days: lop_days} = details

    {emoji, verb} =
      case status do
        "approved" -> {"✅", "approved"}
        "rejected" -> {"❌", "rejected"}
        _ -> {"ℹ", status}
      end

    title = "#{emoji} Leave #{verb}"

    body =
      "Your #{lt} leave (#{sd} → #{ed}, #{days} day(s)) was #{verb}." <>
        if(status == "approved" and lop_days && Decimal.compare(lop_days, Decimal.new(0)) == :gt,
          do: " Note: #{lop_days} day(s) marked as Loss of Pay.",
          else: ""
        )

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "leave_request_#{status}",
      "title" => title,
      "body" => body,
      "data" => Map.new(details, fn {k, v} -> {to_string(k), to_string(v)} end)
    })

    deliver_to_user(employee_user_id, body)

    :ok
  end

  def leave_status_changed(_, _, _, _), do: :ok

  @doc """
  Notify every admin/HR of a company that an employee submitted a
  reimbursement claim.
  """
  def reimbursement_submitted(company_id, %{
        claim_id: claim_id,
        employee_id: employee_id,
        employee_name: employee_name,
        employee_code: employee_code,
        category: category,
        amount: amount,
        description: description
      }) do
    name = employee_name || employee_code || "An employee"
    title = "Reimbursement from #{name}"

    body =
      "#{name} submitted a reimbursement claim for #{category} - INR #{amount}." <>
        if(description && description != "", do: " #{description}", else: "")

    link = if employee_id, do: "/admin/employees/#{employee_id}", else: "/reimbursements"

    data = %{
      "claim_id" => claim_id,
      "employee_id" => employee_id,
      "employee_name" => name,
      "category" => category,
      "amount" => to_string(amount),
      "description" => description || "",
      "link" => link
    }

    notify_admins(company_id, "reimbursement_submitted", title, body, data, link)
  end

  @doc """
  Notify the employee that their reimbursement claim was approved /
  rejected / marked paid. Creates an in-app notification AND sends
  WhatsApp/SMS using the same delivery rules as the other status hooks.
  """
  def reimbursement_status_changed(employee_user_id, company_id, status, details)
      when is_integer(employee_user_id) do
    category = details[:category] || "expense"
    amount = details[:amount]
    reject_reason = details[:reject_reason]

    {emoji, verb} =
      case status do
        "approved" -> {"✅", "approved"}
        "rejected" -> {"❌", "rejected"}
        "paid" -> {"💸", "paid out"}
        _ -> {"ℹ", status}
      end

    title = "#{emoji} Reimbursement #{verb}"

    base = "Your #{category} reimbursement claim of INR #{amount} was #{verb}."

    body =
      case status do
        "rejected" when is_binary(reject_reason) and reject_reason != "" ->
          base <> " Reason: #{reject_reason}"

        _ ->
          base
      end

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "reimbursement_#{status}",
      "title" => title,
      "body" => body,
      "data" => Map.new(details, fn {k, v} -> {to_string(k), to_string(v)} end)
        |> Map.put("link", "/reimbursements")
    })

    deliver_to_user(employee_user_id, body)

    :ok
  end

  def reimbursement_status_changed(_, _, _, _), do: :ok

  @doc """
  Fire a WhatsApp/SMS to every active finance contact on the company,
  asking them to pay this approved claim and reply once done. Falls
  back to SMS if WhatsApp isn't configured (handled by Payroll.SMS).
  Returns the list of phones that were actually attempted so the
  caller can stamp the claim.
  """
  def notify_finance_of_approved_claim(company_id, claim) do
    contacts = Payroll.Reimbursements.list_finance_contacts_for_company(company_id, active_only: true)

    if contacts == [] do
      Logger.info(
        "[Finance notify] company=#{company_id} claim=#{claim.id}: no active finance contacts configured"
      )

      []
    else
      body = build_finance_message(claim, company_id)

      Enum.flat_map(contacts, fn c ->
        case Payroll.SMS.send(c.phone, body) do
          :ok ->
            [c.phone]

          {:ok, _} ->
            [c.phone]

          err ->
            # Audit list only reflects sends that were at least queued
            # successfully — don't claim "forwarded to X" if Twilio /
            # MSG91 returned an error. Failure is logged so the admin
            # can investigate via the droplet logs.
            Logger.warning(
              "[Finance notify] send to #{c.phone} failed: #{inspect(err)}"
            )

            []
        end
      end)
    end
  end

  defp build_finance_message(claim, company_id) do
    company = Payroll.Repo.get(Payroll.Accounts.Company, company_id)
    company_name = (company && company.name) || "Payroll"

    employee_name =
      case claim do
        %{employee: %{user: %{name: n}}} when is_binary(n) and n != "" -> n
        _ -> nil
      end

    employee_code = claim.employee && claim.employee.employee_code
    employee_label = Enum.filter([employee_name, employee_code], & &1) |> Enum.join(" · ")

    type_name =
      case claim do
        %{reimbursement_type: %{name: n}} when is_binary(n) -> n
        _ -> claim.category || "Expense"
      end

    expense_line =
      [
        claim.expense_date && "Expense date: #{claim.expense_date}",
        claim.amount && "Amount: INR #{claim.amount}"
      ]
      |> Enum.filter(& &1)
      |> Enum.join(" · ")

    details_line = format_details_for_message(claim)

    desc_line =
      case claim.description do
        d when is_binary(d) and d != "" -> "Note: #{d}"
        _ -> nil
      end

    receipts_line =
      case claim do
        %{attachments: atts} when is_list(atts) and atts != [] ->
          urls =
            atts
            |> Enum.map(fn a -> attachment_url(a.path) end)
            |> Enum.join("\n  ")

          "Receipts:\n  " <> urls

        _ ->
          nil
      end

    link = "https://payroll.amigo.gg/reimbursements"

    [
      "🧾 Reimbursement to pay - #{company_name}",
      "",
      "Employee: #{employee_label}",
      "Type: #{type_name}",
      details_line,
      expense_line,
      desc_line,
      receipts_line,
      "",
      "Once paid, please reply so the owner can mark it complete.",
      link
    ]
    |> Enum.filter(&(is_binary(&1) and &1 != ""))
    |> Enum.join("\n")
  end

  defp format_details_for_message(%{details: details}) when is_map(details) and map_size(details) > 0 do
    details
    |> Enum.filter(fn {_k, v} -> not is_nil(v) and v != "" end)
    |> Enum.map(fn {k, v} -> "#{humanize_key(k)}: #{format_value(v)}" end)
    |> Enum.join(" · ")
    |> case do
      "" -> nil
      s -> s
    end
  end

  defp format_details_for_message(_), do: nil

  defp humanize_key(k) do
    k
    |> to_string()
    |> String.replace("_", " ")
    |> String.capitalize()
  end

  defp format_value(true), do: "Yes"
  defp format_value(false), do: "No"
  defp format_value(v), do: to_string(v)

  defp attachment_url("/" <> _ = path) do
    "https://payroll.amigo.gg" <> path
  end

  defp attachment_url(path), do: to_string(path)

  @doc """
  Notify every admin/HR of a company that an employee did a late check-in
  (or otherwise needs review on an attendance log).
  """
  def late_checkin_submitted(company_id, %{
        log_id: log_id,
        employee_id: employee_id,
        employee_name: employee_name,
        employee_code: employee_code,
        work_date: work_date,
        late_reason: late_reason,
        check_in_at: check_in_at
      }) do
    name = employee_name || employee_code || "An employee"
    title = "Late check-in - #{name}"

    body =
      "#{name} checked in late on #{work_date}." <>
        if(late_reason && late_reason != "", do: " Reason: #{late_reason}", else: "")

    # Route admins to the central pending-reviews queue so they can
    # approve/reject without first navigating into the employee
    # profile. Previously the link went to /admin/employees/:id which
    # was an extra hop from the actual approval action.
    link = "/admin/attendance"

    data = %{
      "log_id" => log_id,
      "employee_id" => employee_id,
      "employee_name" => name,
      "work_date" => to_string(work_date),
      "late_reason" => late_reason || "",
      "check_in_at" => to_string(check_in_at),
      "link" => link
    }

    # Dedupe across the day. Without this, 5 tech employees
    # arriving at 9:25–9:40 + 2 admins = 10 fresh notifications in
    # the bell every morning; Shashank told us this read as the bell
    # "showing continuously". Admin's count of pending reviews is
    # already surfaced via the dashboard's Approvals queue tile, the
    # Daily Attendance banner, and the sidebar badge — so it's safe
    # to let just the first late check-in of the day ring the bell
    # and the rest update those count surfaces silently.
    notify_admins(company_id, "late_check_in", title, body, data, link,
      dedupe_window_hours: 24)
  end

  @doc """
  Notify the employee that their late check-in has been reviewed by an
  admin — approved as full day, half day, or absent. Creates an in-app
  notification AND sends a WhatsApp/SMS message.
  """
  def late_review_decided(employee_user_id, company_id, decision, %{
        employee_name: name,
        work_date: work_date
      })
      when is_integer(employee_user_id) do
    {emoji, line} =
      case decision do
        "approved" ->
          {"✅",
           "Your late check-in on #{work_date} was approved by admin. Counted as a full day."}

        "half_day" ->
          {"½",
           "Your late check-in on #{work_date} was marked as a half day by admin."}

        "absent" ->
          {"❌",
           "Your late check-in on #{work_date} was marked as absent by admin. Please follow up if needed."}

        _ ->
          {"ℹ", "Your late check-in on #{work_date} was reviewed by admin."}
      end

    title = "#{emoji} Late check-in #{decision_label(decision)}"
    body = line

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "late_review_decided",
      "title" => title,
      "body" => body,
      "data" => %{
        "decision" => decision,
        "work_date" => to_string(work_date),
        "link" => "/attendance"
      }
    })

    # Push to WhatsApp / SMS using the friendly name in the message body.
    short = "Hi #{name || "there"}, #{line}"
    deliver_to_user(employee_user_id, short)

    :ok
  end

  def late_review_decided(_, _, _, _), do: :ok

  @doc """
  Active follow-up alert sent 5h after a late check-in if admin still
  hasn't reviewed it. Unlike `late_checkin_submitted/2` (fired at check-in
  time and deduped daily so the bell doesn't spam), this one fires per
  unresolved row so the admin sees a concrete "Arbaz · 12 May" line for
  each pending case. The expected user is Divya/Shashank, who'll click
  through to `/admin/approvals` and clear the row.

  Triggered by `Payroll.AttendanceCron.alert_stale_late_check_ins/0`.
  """
  @doc """
  Send a scheduled attendance snapshot (morning/evening · check-in/out)
  to all owner + admin users for the company. Creates an in-app
  notification AND fires off WhatsApp/SMS via existing Twilio infra
  (respects NOTIFY_PREFERENCE env var: WhatsApp-first with SMS
  fallback).

  Triggered by `Payroll.AttendanceSnapshot.morning_check_in/0` and
  siblings. Multi-tenant scoped via notify_admins's company_id filter,
  so each company's admins receive only their own snapshot. No dedupe
  window — these are scheduled timer events, each one a distinct moment
  worth pinging.
  """
  def attendance_snapshot(company_id, %{
        title: title,
        body: body,
        shift: shift,
        phase: phase,
        work_date: work_date
      }) do
    link = "/admin/attendance"

    data = %{
      "shift" => shift,
      "phase" => phase,
      "work_date" => work_date,
      "kind" => "attendance_snapshot",
      "link" => link
    }

    notify_admins(company_id, "attendance_snapshot", title, body, data, link)
  end

  @doc """
  Heads-up digest sent the EVENING BEFORE one or more employees go on
  approved leave (fires at 19:00 IST via the systemd timer
  payroll-leave-reminder.timer). One notification per company per
  evening — `Payroll.LeaveReminder` groups all starters into a single
  digest, so Divya gets one ping instead of N.

  Fans out to owner + admin (same set as attendance_snapshot). No
  dedupe window — idempotency is enforced by
  `leave_requests.eve_reminder_sent_at` on the cron side, not here.
  """
  def leave_eve_reminder(company_id, %{title: title, body: body, data: data}) do
    link = data["link"] || "/admin/approvals"
    notify_admins(company_id, "leave_eve_reminder", title, body, data, link)
  end

  @doc """
  Notify owner + admins when an employee checks out before the 8-hour
  minimum. Fired from `Payroll.Attendance.check_out` once the row is
  persisted, so the in-app row + SMS only go out after the check-out
  has actually succeeded. Includes the employee-supplied reason so
  Divya can spot patterns of short days without opening the row.

  Args map:
    * `:employee_id`        — integer
    * `:employee_name`      — display name for the message body
    * `:attendance_log_id`  — for the dashboard deep-link
    * `:hours_worked`       — float (e.g. 6.42)
    * `:required_hours`     — int (currently 8)
    * `:reason`             — non-empty string the employee supplied
    * `:check_out_at`       — UTC DateTime
  """
  def early_checkout(company_id, %{
        employee_id: employee_id,
        employee_name: name,
        attendance_log_id: log_id,
        hours_worked: hours,
        required_hours: required,
        reason: reason,
        check_out_at: %DateTime{} = checkout_at
      }) do
    title = "🕓 Early checkout — #{name}"

    ist = DateTime.add(checkout_at, 5 * 3600 + 30 * 60, :second)
    time_str = format_hhmm(ist.hour, ist.minute)
    hours_str = :erlang.float_to_binary(hours, decimals: 1)
    _ = required

    # SMS / in-app body intentionally omits the "minimum is Xh" line.
    # Owner only cares about WHO + WHEN + HOW LONG + WHY — the gate
    # threshold itself is an implementation detail of the policy, not
    # context the owner needs in every alert. Himanshu 2026-06-08.
    body =
      "#{name} checked out at #{time_str} after working #{hours_str} hours. " <>
        "Reason: #{reason}"

    data = %{
      "employee_id" => to_string(employee_id),
      "attendance_log_id" => to_string(log_id),
      "hours_worked" => hours_str,
      "required_hours" => to_string(required),
      "reason" => reason,
      "kind" => "early_checkout",
      "link" => "/admin/employees/#{employee_id}"
    }

    notify_admins(
      company_id,
      "early_checkout",
      title,
      body,
      data,
      "/admin/employees/#{employee_id}"
    )
  end

  def early_checkout(_, _), do: :ok

  defp format_hhmm(hour, minute) do
    {h12, period} =
      cond do
        hour == 0 -> {12, "AM"}
        hour < 12 -> {hour, "AM"}
        hour == 12 -> {12, "PM"}
        true -> {hour - 12, "PM"}
      end

    "#{h12}:#{String.pad_leading(Integer.to_string(minute), 2, "0")} #{period}"
  end

  @doc """
  Notify the employee when an admin marks their day Present / Absent /
  Half-day from the daily-attendance grid (covers the no-late-check-in
  case — late check-ins go through `late_review_decided/4` instead).

  In-app bell + WhatsApp/SMS via the existing Twilio rail. Mirrors the
  late-review path so the employee never has to discover an admin
  decision by chance on the next pay-run. Repro that inspired this:
  Himanshu 2026-06-05 — admin marked him absent at 9:30 IST and he
  only saw it three hours later when checking the dashboard.
  """
  def admin_marked_attendance(employee_user_id, company_id, status, %{
        employee_name: name,
        work_date: work_date,
        reason: reason
      })
      when is_integer(employee_user_id) and status in ["present", "absent", "half_day"] do
    {emoji, label, line} =
      case status do
        "present" ->
          {"✅", "Marked present",
           "Admin marked you Present for #{work_date}."}

        "absent" ->
          {"❌", "Marked absent",
           "Admin marked you Absent for #{work_date}. " <>
             "Please follow up if you think this is wrong."}

        "half_day" ->
          {"½", "Marked half-day",
           "Admin marked you as Half-day for #{work_date}."}
      end

    reason_suffix =
      case reason do
        s when is_binary(s) and s != "" -> " Reason: #{s}."
        _ -> ""
      end

    title = "#{emoji} #{label}"
    body = line <> reason_suffix

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "admin_marked_attendance",
      "title" => title,
      "body" => body,
      "data" => %{
        "status" => status,
        "work_date" => to_string(work_date),
        "reason" => reason || "",
        "link" => "/attendance"
      }
    })

    deliver_to_user(employee_user_id, "Hi #{name || "there"}, #{line}#{reason_suffix}")

    :ok
  end

  def admin_marked_attendance(_, _, _, _), do: :ok

  @doc """
  Notify the employee when an admin force-closes their attendance via
  the /admin/attendance "🆘 Emergency checkout" button (Divya 2026-06-08
  case — employee finished shift but forgot to tap out on the shared
  kiosk).

  Distinct from `admin_marked_attendance/4` because the action is
  closing-an-open-row, not marking-a-day. Wording needs to match:
  "Admin marked you Present" makes no sense when the employee was
  already checked in — they need to know an admin closed their
  check-out and what the day will count as for payroll.

  day_status: "full" | "half" | "absent" (defaults to "full" if nil).
  Drives the "Counts as: …" suffix so the employee knows immediately
  whether this day will be paid in full, half, or voided.
  """
  def admin_emergency_checkout(employee_user_id, company_id, %{
        employee_name: name,
        work_date: work_date,
        checkout_time: checkout_time,
        reason: reason,
        day_status: day_status
      })
      when is_integer(employee_user_id) do
    counts_as =
      case day_status do
        "half" -> "Counts as a half day."
        "absent" -> "Won't count (marked absent)."
        _ -> "Counts as a full work day."
      end

    reason_line =
      case reason do
        s when is_binary(s) and s != "" -> " Reason: #{s}."
        _ -> ""
      end

    title = "🆘 Admin closed your attendance"

    body =
      "Admin checked you out at #{checkout_time} for #{work_date}." <>
        reason_line <> " " <> counts_as

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "admin_emergency_checkout",
      "title" => title,
      "body" => body,
      "data" => %{
        "work_date" => to_string(work_date),
        "checkout_time" => checkout_time,
        "reason" => reason || "",
        "day_status" => day_status || "full",
        "link" => "/attendance"
      }
    })

    deliver_to_user(
      employee_user_id,
      "Hi #{name || "there"}, admin closed your attendance at " <>
        "#{checkout_time} for #{work_date}.#{reason_line} #{counts_as}"
    )

    :ok
  end

  def admin_emergency_checkout(_, _, _), do: :ok

  def late_check_in_needs_attention(company_id, %{
        log_id: log_id,
        employee_id: employee_id,
        employee_name: employee_name,
        employee_code: employee_code,
        work_date: work_date,
        late_reason: late_reason,
        check_in_at: check_in_at,
        hours_pending: hours_pending
      }) do
    name = employee_name || employee_code || "An employee"

    title = "Need your attention — #{name} late check-in"

    body =
      "#{name} ka #{work_date} ka late check-in abhi tak review nahi hua " <>
        "(#{hours_pending}h pending)." <>
        if(late_reason && late_reason != "",
          do: " Reason: \"#{late_reason}\".",
          else: ""
        ) <>
        " Decide karo: Approve / Half-day / Absent."

    link = "/admin/approvals"

    data = %{
      "log_id" => log_id,
      "employee_id" => employee_id,
      "employee_name" => name,
      "work_date" => to_string(work_date),
      "late_reason" => late_reason || "",
      "check_in_at" => to_string(check_in_at),
      "hours_pending" => hours_pending,
      "kind" => "late_check_in_needs_attention",
      "link" => link
    }

    # Intentionally NOT deduped here — each pending row deserves its own
    # nudge. The cron's alert_sent_at check prevents the same row from
    # being re-alerted every 30 min, which is the real spam vector.
    notify_admins(company_id, "late_check_in_needs_attention", title, body, data, link)
  end

  defp decision_label("approved"), do: "approved"
  defp decision_label("half_day"), do: "→ half day"
  defp decision_label("absent"), do: "→ absent"
  defp decision_label(d), do: d

  @doc """
  An admin deleted one of the employee's KYC documents (PAN, Aadhaar,
  etc.) because it was wrong / unreadable. The employee gets pinged so
  they know to upload a valid replacement — without this they'd never
  know their record went missing.

  No-ops when `employee_user_id` is nil (e.g. document belonged to a
  display-only user with no login).
  """
  def document_deleted(employee_user_id, company_id, kind, title, deleter_name)
      when is_integer(employee_user_id) do
    label =
      case to_string(kind) do
        "pan" -> "PAN card"
        "aadhaar" -> "Aadhaar"
        other -> other
      end

    title_line = "📄 Your #{label} was removed"

    body =
      "#{deleter_name} removed your #{label} (#{title}). " <>
        "Please upload a valid document from the Documents page in the app."

    create_notification(%{
      "user_id" => employee_user_id,
      "company_id" => company_id,
      "type" => "document_deleted",
      "title" => title_line,
      "body" => body,
      "data" => %{
        "kind" => to_string(kind),
        "title" => to_string(title),
        "deleted_by" => to_string(deleter_name)
      }
    })

    deliver_to_user(employee_user_id, body)

    :ok
  end

  def document_deleted(_, _, _, _, _), do: :ok

  @doc """
  Reminder ping: the employee checked in N hours ago but never checked
  out. Sent by Payroll.CheckOutReminder when their shift end + 1h has
  elapsed. Both in-app notification and SMS / WhatsApp.

  `elapsed_hours` is how long ago they checked in, rounded — used in
  the message body so the employee sees how long they've been on the
  clock.
  """
  def checkout_reminder(user_id, company_id, log_id, elapsed_hours)
      when is_integer(user_id) do
    title = "🕒 Don't forget to check out"

    body =
      "You checked in around #{elapsed_hours} hour(s) ago and haven't checked out yet. " <>
        "Open the app and tap Check out so your hours record correctly."

    create_notification(%{
      "user_id" => user_id,
      "company_id" => company_id,
      "type" => "forgot_checkout",
      "title" => title,
      "body" => body,
      "data" => %{
        "attendance_log_id" => to_string(log_id),
        "elapsed_hours" => to_string(elapsed_hours)
      }
    })

    deliver_to_user(user_id, body)

    :ok
  end

  def checkout_reminder(_, _, _, _), do: :ok

  @doc """
  In-app alert (no SMS) to the owners/admins of every company the requester
  belongs to, telling them this person asked to delete their account and data
  — the Google Play account-deletion flow. `contact` is the email or phone
  entered on the public /account-deletion page.

  Returns `{:ok, n}` (number of admins notified) or `:no_account` when the
  contact matches no user.
  """
  def account_deletion_requested(contact, name \\ nil, reason \\ nil) do
    case find_user_by_contact(contact) do
      nil ->
        :no_account

      %User{} = user ->
        company_ids =
          from(m in Membership,
            where: m.user_id == ^user.id and m.active == true,
            select: m.company_id
          )
          |> Repo.all()
          |> Enum.uniq()

        who = if name in [nil, ""], do: contact, else: "#{name} (#{contact})"
        reason_part = if reason in [nil, ""], do: "", else: " Reason: #{reason}."
        title = "🗑️ Account deletion requested"

        body =
          "#{who} requested deletion of their account and personal data." <>
            reason_part <> " Verify their identity and delete within 30 days."

        data = %{"contact" => contact, "requested_name" => name || "", "reason" => reason || ""}

        count =
          Enum.reduce(company_ids, 0, fn company_id, acc ->
            acc + notify_admins_inapp(company_id, "account_deletion_request", title, body, data)
          end)

        {:ok, count}
    end
  end

  defp find_user_by_contact(contact) do
    contact = contact |> to_string() |> String.trim()

    cond do
      contact == "" -> nil
      String.contains?(contact, "@") -> Payroll.Accounts.get_user_by_email(String.downcase(contact))
      true -> Payroll.Accounts.get_user_by_phone(contact)
    end
  end

  # In-app-only fan-out to a company's owners/admins (no SMS). Used for
  # low-volume operational alerts such as account-deletion requests.
  defp notify_admins_inapp(company_id, type, title, body, data) do
    admin_ids =
      from(m in Membership,
        join: u in User,
        on: m.user_id == u.id,
        where: m.company_id == ^company_id and m.active == true and m.role in ["owner", "admin"],
        select: u.id
      )
      |> Repo.all()

    Enum.each(admin_ids, fn user_id ->
      create_notification(%{
        "user_id" => user_id,
        "company_id" => company_id,
        "type" => type,
        "title" => title,
        "body" => body,
        "data" => data
      })
    end)

    length(admin_ids)
  end

  # ----- Core fan-out -----

  defp notify_admins(company_id, type, title, body, data, link \\ nil, opts \\ []) do
    admin_users =
      from(m in Membership,
        join: u in User,
        on: m.user_id == u.id,
        where: m.company_id == ^company_id and m.active == true and m.role in ["owner", "admin"],
        select: u
      )
      |> Repo.all()

    sms_url = "https://payroll.amigo.gg" <> (link || "/dashboard")

    # Dedup window: when set, skip creating a new in-app notification
    # for any admin who already has an UNREAD one of the same `type`
    # within the lookback. SMS is suppressed too — high-frequency
    # types (late_check_in is the obvious one) shouldn't spam either
    # channel just because three more events fired in the same hour.
    # Read-and-cleared notifications don't count, so once the admin
    # taps the bell the next event surfaces normally.
    dedupe_hours = Keyword.get(opts, :dedupe_window_hours, 0)

    Enum.each(admin_users, fn user ->
      if dedupe_hours > 0 and admin_has_unread_of_type?(user.id, company_id, type, dedupe_hours) do
        :skip
      else
        create_notification(%{
          "user_id" => user.id,
          "company_id" => company_id,
          "type" => type,
          "title" => title,
          "body" => body,
          "data" => data
        })

        if user.phone do
          # Branded prefix on every admin SMS so the recipient can
          # recognize it among the noise + whitelist the sender easily.
          # Indian phones often file SMS from US long codes (+1 510 in
          # our case) into a "promotional" / spam folder; a clear,
          # uppercase brand string in the first 20 characters helps the
          # recipient spot a real ops message in a Truecaller / Jio
          # default-app folder. Added 2026-06-08 per Himanshu — Divya
          # had been missing leave-related SMS because the US sender
          # ID looked spammy and there was no obvious brand on the body.
          deliver(user.phone, "AMIGO PAYROLL — #{title}: #{body} #{sms_url}")
        end

        # FCM push to every device this admin has registered. Belt-and-
        # suspenders for the SMS rail: India long-code SMS lands in
        # Truecaller/Jio spam folders ~20-40% of the time, and admins
        # who installed the mobile app expect a notification chime, not
        # to discover events on the next dashboard refresh.
        # Repro: Divya 2026-06-07 leave-eve reminder — SMS was carrier-
        # ACK'd as delivered but invisible to her on the phone.
        push_to_user(user.id, type, title, body, Map.merge(data, %{"link" => link || "/dashboard"}))
      end
    end)

    :ok
  end

  defp create_notification(attrs) do
    result =
      %Notification{}
      |> Notification.changeset(attrs)
      |> Repo.insert()

    # Fire FCM push alongside every successful insertion so the in-app
    # bell + the OS-level notification stay in lockstep. Skipped for
    # admin rows because notify_admins/7 handles those itself (the user
    # struct is already in scope there, no second User lookup needed).
    # Failures here are intentionally swallowed: push is best-effort,
    # the in-app row must NOT roll back if FCM is misbehaving.
    case result do
      {:ok, %Notification{user_id: uid, type: type, title: title, body: body, data: data}}
      when is_integer(uid) ->
        # notify_admins/7 already pushes — skip these to avoid
        # double-push. Identified by type starting with the admin
        # broadcast prefix or matching the admin types list.
        unless admin_broadcast_type?(type) do
          push_to_user(uid, type, title || "Amigo PayRoll", body || "", data || %{})
        end

      _ ->
        :ok
    end

    result
  end

  # Notification types that fan out through notify_admins/7 (the path
  # which already calls push_to_user for every admin). Listing them
  # explicitly so create_notification skips firing a SECOND push and
  # the admin device doesn't buzz twice for the same event.
  #
  # Keep this list in lockstep with the literal type strings in
  # notify_admins/7 call sites (see leave_applied, late_check_in,
  # attendance_snapshot, leave_eve_reminder, etc.).
  defp admin_broadcast_type?(t) when is_binary(t) do
    t in [
      "leave_request_created",
      "emergency_leave_applied",
      "reimbursement_submitted",
      "late_check_in",
      "late_check_in_needs_attention",
      "attendance_snapshot",
      "leave_eve_reminder",
      "early_checkout"
    ]
  end

  defp admin_broadcast_type?(_), do: false

  # True when this admin already has an unread notification of the
  # given type within the lookback window. Used by notify_admins/7
  # to suppress duplicate bells for high-frequency events — see the
  # comment above the `dedupe_hours` block for the user-facing reason.
  defp admin_has_unread_of_type?(user_id, company_id, type, hours)
       when is_integer(hours) and hours > 0 do
    since = DateTime.utc_now() |> DateTime.add(-hours * 3600, :second)

    Repo.exists?(
      from n in Notification,
        where:
          n.user_id == ^user_id and
            n.company_id == ^company_id and
            n.type == ^type and
            is_nil(n.read_at) and
            n.inserted_at >= ^since
    )
  end

  defp deliver_to_user(user_id, body) do
    case Repo.get(User, user_id) do
      %User{phone: phone} = user when is_binary(phone) and phone != "" ->
        if employee_inactive?(user_id) do
          # Resigned / inactive employees should not receive
          # personalised SMS (leave decisions, attendance marks,
          # checkout reminders, document deletions, etc.). They can't
          # log in anyway — sending to a phone they've already moved
          # on from is noise. Owner-only users (no employee row) fall
          # through to deliver — their notifications still ship.
          # Added 2026-06-08 per Himanshu.
          Logger.info(
            "[Notifications] Skip SMS to inactive user_id=#{user_id} (#{user.name}) — employee is resigned/inactive"
          )

          :skipped_inactive

        else
          deliver(phone, body)
        end

      _ ->
        :ok
    end
  end

  # True iff the user has at least one employee row AND none of them is
  # status="active". Owner-only users (no employee row at all) return
  # false so notifications keep flowing for them.
  defp employee_inactive?(user_id) do
    has_emp? =
      Repo.exists?(from e in Payroll.HR.Employee, where: e.user_id == ^user_id)

    if has_emp? do
      not Repo.exists?(
        from e in Payroll.HR.Employee,
          where: e.user_id == ^user_id and e.status == "active"
      )
    else
      false
    end
  end

  # Push the same alert to every FCM device the user has registered.
  # Best-effort: failures are logged + the dead tokens are pruned, but
  # nothing in the caller depends on the result. Safe to call even when
  # the user has no app installed (returns :no_tokens silently).
  #
  # Title is what shows in the OS heads-up; data is a string-keyed map
  # passed verbatim (FCM rejects nested types so caller pre-serializes).
  defp push_to_user(user_id, type, title, body, data) when is_integer(user_id) do
    # Same active-employee gate as deliver_to_user — even if a dead
    # device token survived the resignation flow (auto-signout drops
    # tokens but rare race conditions could leave one behind), don't
    # buzz a phone the resigned employee may no longer own.
    if employee_inactive?(user_id) do
      :skipped_inactive
    else
      do_push_to_user(user_id, type, title, body, data)
    end
  end

  defp push_to_user(_, _, _, _, _), do: :ok

  defp do_push_to_user(user_id, type, title, body, data) do
    tokens =
      from(d in DeviceToken,
        where: d.user_id == ^user_id,
        order_by: [desc: d.last_seen_at]
      )
      |> Repo.all()

    case tokens do
      [] ->
        :no_tokens

      _ ->
        # Stringify the data map up-front so FCM doesn't reject (it
        # rejects nested maps + non-string scalars in the data field).
        # `to_string` on a list of ints returns a garbled charlist —
        # use Jason for anything that isn't already a binary/atom/number.
        string_data =
          data
          |> Map.put("type", to_string(type))
          |> Map.new(fn {k, v} -> {to_string(k), stringify_value(v)} end)

        Enum.each(tokens, fn t ->
          case FCM.send(t.fcm_token, title, body, string_data) do
            {:ok, :sent} ->
              Logger.info("[Push] sent user=#{user_id} type=#{type} token=#{String.slice(t.fcm_token, 0, 12)}…")

            {:error, :unregistered} ->
              Repo.delete(t)
              Logger.info("[Push] pruned dead token user=#{user_id}")

            {:error, :unconfigured} ->
              # FCM creds aren't set on this deployment. Log a warning
              # so this state is visible in journalctl — until task #38
              # (upload firebase-service-account.json to /opt/payroll)
              # is completed, every push silently fails. We discovered
              # this gap 2026-06-08 when Divya was supposed to be
              # getting push notifications but Firebase was never
              # configured in prod.
              Logger.warning(
                "[Push] FCM is unconfigured (firebase-service-account.json missing) — " <>
                  "skipping push for user=#{user_id} type=#{type}. " <>
                  "Complete Firebase setup to unblock push delivery."
              )

            {:error, reason} ->
              Logger.warning("[Push] user=#{user_id} type=#{type} failed: #{inspect(reason)}")
          end
        end)

        :ok
    end
  end

  # FCM data payload must be strings. Coerce gracefully: binaries pass
  # through, atoms/numbers convert directly, anything compound (lists,
  # tuples, nested maps) goes through Jason so the client app can
  # JSON.parse it back. Falling back to inspect/2 keeps the call infallible
  # for weird shapes — push must NOT crash the calling pipeline.
  defp stringify_value(v) when is_binary(v), do: v
  defp stringify_value(v) when is_atom(v), do: Atom.to_string(v)
  defp stringify_value(v) when is_number(v), do: to_string(v)

  defp stringify_value(v) do
    case Jason.encode(v) do
      {:ok, json} -> json
      {:error, _} -> inspect(v)
    end
  end

  defp deliver(phone, body) do
    # Delegate to Payroll.SMS.send which respects the NOTIFY_PREFERENCE
    # env var (sms / whatsapp / whatsapp_only). Previously this function
    # always used WhatsApp when TWILIO_WHATSAPP_FROM was set, which meant
    # late-check-in approval notifications never came as SMS even after
    # we flipped NOTIFY_PREFERENCE=sms.
    if Payroll.SMS.configured?() do
      Payroll.SMS.send(phone, body)
    else
      :ok
    end
  end

  defp send_whatsapp(phone, body, from) do
    sid = System.get_env("TWILIO_ACCOUNT_SID")
    token = System.get_env("TWILIO_AUTH_TOKEN")
    to_e164 = Payroll.SMS.Twilio.to_e164(phone)
    to = "whatsapp:" <> to_e164

    case Req.post(
           "https://api.twilio.com/2010-04-01/Accounts/#{sid}/Messages.json",
           form: [{"To", to}, {"From", from}, {"Body", body}],
           auth: {:basic, "#{sid}:#{token}"}
         ) do
      {:ok, %{status: status}} when status in 200..299 ->
        :ok

      {:ok, %{status: status, body: resp}} ->
        Logger.warning(
          "[Notifications] WhatsApp #{status} — falling back to SMS: #{inspect(resp)}"
        )

        Payroll.SMS.send(phone, body)

      {:error, err} ->
        Logger.warning("[Notifications] WhatsApp HTTP failed — falling back to SMS: #{inspect(err)}")
        Payroll.SMS.send(phone, body)
    end
  end

  # ----- Reads / mutations -----

  def list_for_user(user_id, opts \\ []) do
    limit = Keyword.get(opts, :limit, 30)
    only_unread? = Keyword.get(opts, :unread_only, false)

    base =
      from(n in Notification,
        where: n.user_id == ^user_id,
        order_by: [desc: n.inserted_at],
        limit: ^limit
      )

    q = if only_unread?, do: from(n in base, where: is_nil(n.read_at)), else: base

    Repo.all(q)
  end

  def unread_count(user_id) do
    from(n in Notification, where: n.user_id == ^user_id and is_nil(n.read_at))
    |> Repo.aggregate(:count, :id)
  end

  def mark_read(notification_id, user_id) do
    case Repo.get_by(Notification, id: notification_id, user_id: user_id) do
      nil ->
        {:error, :not_found}

      n ->
        n
        |> Notification.changeset(%{
          "read_at" => DateTime.utc_now() |> DateTime.truncate(:second)
        })
        |> Repo.update()
    end
  end

  def mark_all_read(user_id) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    {n, _} =
      from(no in Notification, where: no.user_id == ^user_id and is_nil(no.read_at))
      |> Repo.update_all(set: [read_at: now, updated_at: now])

    {:ok, n}
  end
end
