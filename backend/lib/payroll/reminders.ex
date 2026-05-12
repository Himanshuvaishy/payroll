defmodule Payroll.Reminders do
  @moduledoc """
  Periodic worker that nudges admins about pending approvals.

  Runs every 30 minutes. For any leave_request that is:
    - status = "pending"
    - submitted >= 24 hours ago
    - reminder_sent_at IS NULL

  ...we send a WhatsApp message (preferred) or SMS to every admin/HR member
  of the employee's company who has a phone on file, and stamp
  reminder_sent_at on the request so we don't re-spam.

  WhatsApp uses the same Twilio integration when TWILIO_WHATSAPP_FROM is
  configured (e.g. "whatsapp:+14155238886" — Twilio's sandbox sender).
  Otherwise we fall back to SMS via the existing Payroll.SMS module.
  """

  use GenServer
  require Logger

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Attendance.LeaveRequest
  alias Payroll.HR.Employee
  alias Payroll.Accounts.{Membership, User}

  @check_interval_ms 30 * 60 * 1000
  @first_check_after_ms 60_000

  def start_link(_opts) do
    GenServer.start_link(__MODULE__, :ok, name: __MODULE__)
  end

  @impl true
  def init(:ok) do
    Process.send_after(self(), :tick, @first_check_after_ms)
    {:ok, %{}}
  end

  @impl true
  def handle_info(:tick, state) do
    try do
      send_pending_reminders()
    rescue
      e ->
        Logger.error("[Reminders] crashed: #{inspect(e)}")
    end

    Process.send_after(self(), :tick, @check_interval_ms)
    {:noreply, state}
  end

  @doc """
  Runs the reminder pass once. Exposed so admins/tests can trigger it manually.
  """
  def send_pending_reminders do
    cutoff = DateTime.utc_now() |> DateTime.add(-24 * 3600, :second) |> DateTime.truncate(:second)

    overdue =
      from(r in LeaveRequest,
        where:
          r.status == "pending" and
            r.inserted_at < ^cutoff and
            is_nil(r.reminder_sent_at),
        preload: [employee: :user, leave_type: []]
      )
      |> Repo.all()

    Enum.each(overdue, &remind_for_request/1)

    {:ok, length(overdue)}
  end

  defp remind_for_request(%LeaveRequest{} = r) do
    company_id = r.employee && r.employee.company_id

    admin_phones =
      if company_id do
        from(m in Membership,
          join: u in User,
          on: m.user_id == u.id,
          where:
            m.company_id == ^company_id and
              m.active == true and
              m.role in ["owner", "admin"] and
              not is_nil(u.phone),
          select: %{name: u.name, phone: u.phone}
        )
        |> Repo.all()
      else
        []
      end

    employee_name =
      case r.employee do
        %Employee{user: %{name: n}} -> n
        %Employee{employee_code: c} -> c
        _ -> "An employee"
      end

    leave_type_name =
      case r.leave_type do
        %{name: n} -> n
        _ -> "leave"
      end

    body =
      "Amigo's PayRoll reminder: #{employee_name} has a pending #{leave_type_name} request " <>
        "(#{r.start_date} → #{r.end_date}, #{r.days} day(s)) waiting for approval since #{format_when(r.inserted_at)}. " <>
        "Please review and take action on the dashboard."

    Enum.each(admin_phones, fn %{phone: phone} -> deliver(phone, body) end)

    if length(admin_phones) > 0 do
      r
      |> LeaveRequest.changeset(%{
        "reminder_sent_at" => DateTime.utc_now() |> DateTime.truncate(:second)
      })
      |> Repo.update!()

      Logger.info(
        "[Reminders] notified #{length(admin_phones)} admin(s) about leave_request id=#{r.id}"
      )
    end
  end

  defp deliver(phone, body) do
    whatsapp_from = System.get_env("TWILIO_WHATSAPP_FROM")

    cond do
      is_binary(whatsapp_from) and whatsapp_from != "" ->
        send_whatsapp(phone, body, whatsapp_from)

      Payroll.SMS.configured?() ->
        Payroll.SMS.send(phone, body)

      true ->
        Logger.warning("[Reminders] no SMS/WhatsApp configured — skipping #{phone}")
        :ok
    end
  end

  defp send_whatsapp(phone, body, from) do
    sid = System.get_env("TWILIO_ACCOUNT_SID")
    token = System.get_env("TWILIO_AUTH_TOKEN")

    to_e164 = Payroll.SMS.Twilio.to_e164(phone)
    to_whatsapp = "whatsapp:" <> to_e164

    case Req.post(
           "https://api.twilio.com/2010-04-01/Accounts/#{sid}/Messages.json",
           form: [{"To", to_whatsapp}, {"From", from}, {"Body", body}],
           auth: {:basic, "#{sid}:#{token}"}
         ) do
      {:ok, %{status: status, body: resp}} when status in 200..299 ->
        {:ok, resp}

      {:ok, %{status: status, body: resp}} ->
        Logger.warning(
          "[Reminders] WhatsApp send failed (#{status}) — falling back to SMS: #{inspect(resp)}"
        )

        Payroll.SMS.send(phone, body)

      {:error, err} ->
        Logger.warning(
          "[Reminders] WhatsApp HTTP failure — falling back to SMS: #{inspect(err)}"
        )

        Payroll.SMS.send(phone, body)
    end
  end

  defp format_when(%DateTime{} = ts) do
    # Crude IST-ish formatting
    ist = DateTime.add(ts, 19_800, :second)
    "#{ist.year}-#{pad(ist.month)}-#{pad(ist.day)} #{pad(ist.hour)}:#{pad(ist.minute)} IST"
  end

  defp pad(n) when n < 10, do: "0#{n}"
  defp pad(n), do: to_string(n)
end
