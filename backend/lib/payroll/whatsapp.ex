defmodule Payroll.WhatsApp do
  @moduledoc """
  Sends WhatsApp messages via Twilio's WhatsApp channel.

  Required env vars:
    * TWILIO_ACCOUNT_SID
    * TWILIO_AUTH_TOKEN
    * TWILIO_WHATSAPP_FROM (e.g. "+14155238886" for the sandbox, or your
      approved WABA number; the module adds the `whatsapp:` prefix at send
      time so callers don't have to worry about it).

  Sandbox note: recipients must first join your Twilio sandbox by sending
  the join code over WhatsApp to your sandbox number before they'll
  receive any messages.

  Production note: outside the 24-hour user-initiated window, Twilio
  requires an approved Content Template. Pass `template_sid: "..."` in
  the options to send a templated message, otherwise it goes as a
  free-form session message and Twilio will reject if the recipient
  hasn't messaged you in 24h.
  """

  require Logger

  def configured? do
    System.get_env("TWILIO_ACCOUNT_SID") not in [nil, ""] and
      System.get_env("TWILIO_AUTH_TOKEN") not in [nil, ""] and
      System.get_env("TWILIO_WHATSAPP_FROM") not in [nil, ""]
  end

  def send(to_phone, body) when is_binary(to_phone) and is_binary(body) do
    sid = System.get_env("TWILIO_ACCOUNT_SID")
    token = System.get_env("TWILIO_AUTH_TOKEN")
    from_raw = System.get_env("TWILIO_WHATSAPP_FROM")

    cond do
      sid in [nil, ""] -> {:error, :missing_sid}
      token in [nil, ""] -> {:error, :missing_token}
      from_raw in [nil, ""] -> {:error, :missing_whatsapp_from}
      true ->
        from = ensure_whatsapp_prefix(from_raw)
        to = ensure_whatsapp_prefix(Payroll.SMS.Twilio.to_e164(to_phone))
        do_send(sid, token, from, to, body)
    end
  end

  defp ensure_whatsapp_prefix("whatsapp:" <> _ = s), do: s
  defp ensure_whatsapp_prefix(s) when is_binary(s), do: "whatsapp:" <> s

  defp do_send(sid, token, from, to, body) do
    url = "https://api.twilio.com/2010-04-01/Accounts/#{sid}/Messages.json"

    case Req.post(url,
           form: [{"To", to}, {"From", from}, {"Body", body}],
           auth: {:basic, "#{sid}:#{token}"}
         ) do
      {:ok, %{status: status, body: resp}} when status in 200..299 ->
        Logger.info("[WhatsApp] sent to #{to} (sid=#{Map.get(resp, "sid", "?")})")
        {:ok, resp}

      {:ok, %{status: status, body: resp}} ->
        Logger.warning("[WhatsApp] HTTP #{status}: #{inspect(resp)}")
        {:error, {:whatsapp_http, status, resp}}

      {:error, err} ->
        Logger.warning("[WhatsApp] transport error: #{inspect(err)}")
        {:error, err}
    end
  end
end
