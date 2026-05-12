defmodule Payroll.SMS do
  @moduledoc """
  Sends SMS via the configured provider.

  Provider is picked at runtime from the SMS_PROVIDER env var:
    * `twilio` — Twilio REST API (default if TWILIO_ACCOUNT_SID is set)
    * `msg91`  — MSG91 Send SMS API (good for India, cheaper, requires DLT)
    * unset / none — disabled (returns {:error, :not_configured})

  Adding a new provider is a single module that exports `send/2`:
      Payroll.SMS.Foo.send(phone, body) -> {:ok, _} | {:error, reason}
  """

  require Logger

  @doc """
  Send a message to the given phone number with the given body.

  Delivery preference (configurable via NOTIFY_PREFERENCE env var):
    * "whatsapp" (default when TWILIO_WHATSAPP_FROM is set) — try WhatsApp
      first, fall back to SMS if WhatsApp fails.
    * "sms" — SMS only.
    * "whatsapp_only" — WhatsApp with no SMS fallback.

  Returns `{:ok, info}` on success, `{:error, reason}` on failure.
  """
  def send(phone, body) when is_binary(phone) and is_binary(body) do
    case delivery_preference() do
      :whatsapp_first ->
        case Payroll.WhatsApp.send(phone, body) do
          {:ok, _} = ok ->
            ok

          {:error, reason} ->
            Logger.info(
              "[Notify] WhatsApp failed (#{inspect(reason)}); falling back to SMS for #{phone}"
            )

            sms_send(phone, body)
        end

      :whatsapp_only ->
        Payroll.WhatsApp.send(phone, body)

      :sms_only ->
        sms_send(phone, body)
    end
  end

  defp sms_send(phone, body) do
    case provider() do
      :twilio -> Payroll.SMS.Twilio.send(phone, body)
      :msg91 -> Payroll.SMS.Msg91.send(phone, body)
      _ -> {:error, :not_configured}
    end
  end

  defp delivery_preference do
    case System.get_env("NOTIFY_PREFERENCE") do
      "sms" -> :sms_only
      "whatsapp_only" -> :whatsapp_only
      "whatsapp" -> :whatsapp_first
      _ ->
        # Auto: prefer WhatsApp when configured, else SMS
        if Payroll.WhatsApp.configured?(), do: :whatsapp_first, else: :sms_only
    end
  end

  @doc """
  Returns true if any delivery channel (SMS or WhatsApp) is configured.
  """
  def configured? do
    provider() != :none or Payroll.WhatsApp.configured?()
  end

  defp provider do
    case System.get_env("SMS_PROVIDER") do
      "twilio" ->
        :twilio

      "msg91" ->
        :msg91

      nil ->
        # Auto-detect: if Twilio creds are present, use Twilio.
        cond do
          System.get_env("TWILIO_ACCOUNT_SID") not in [nil, ""] -> :twilio
          System.get_env("MSG91_AUTH_KEY") not in [nil, ""] -> :msg91
          true -> :none
        end

      _ ->
        :none
    end
  end
end
