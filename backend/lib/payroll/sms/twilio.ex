defmodule Payroll.SMS.Twilio do
  @moduledoc """
  Twilio REST API client for sending SMS.

  Required env vars:
    * TWILIO_ACCOUNT_SID
    * TWILIO_AUTH_TOKEN
    * TWILIO_FROM_NUMBER  (E.164 format, e.g. "+15551234567")

  Trial accounts can only SMS verified caller IDs — verify the recipient
  number at https://console.twilio.com/us1/develop/phone-numbers/manage/verified.
  """

  require Logger

  def send(to_phone, body) do
    sid = System.get_env("TWILIO_ACCOUNT_SID")
    token = System.get_env("TWILIO_AUTH_TOKEN")
    from = System.get_env("TWILIO_FROM_NUMBER")

    cond do
      sid in [nil, ""] -> {:error, :missing_sid}
      token in [nil, ""] -> {:error, :missing_token}
      from in [nil, ""] -> {:error, :missing_from}
      true -> do_send(sid, token, from, to_e164(to_phone), body)
    end
  end

  @doc """
  Normalize a phone number to E.164. Defaults to India (+91) when no country
  code is present, since this is an India-first product.

  Accepts:
    "+919876543210" -> "+919876543210"
    "919876543210"  -> "+919876543210"
    "9876543210"    -> "+919876543210"
    "09876543210"   -> "+919876543210"
    "+1 555-123-4567" -> "+15551234567"
  """
  def to_e164(phone) when is_binary(phone) do
    cleaned = String.replace(phone, ~r/[\s\-()]/, "") |> String.trim()

    cond do
      # Already E.164: starts with +, keep as-is
      String.starts_with?(cleaned, "+") ->
        cleaned

      # 12 digits starting with 91: assume +91 missing
      Regex.match?(~r/^91\d{10}$/, cleaned) ->
        "+" <> cleaned

      # 11 digits starting with 0: strip leading 0, prepend +91
      Regex.match?(~r/^0\d{10}$/, cleaned) ->
        "+91" <> String.trim_leading(cleaned, "0")

      # 10 digits: assume Indian mobile, prepend +91
      Regex.match?(~r/^\d{10}$/, cleaned) ->
        "+91" <> cleaned

      # Anything else: return as-is and let Twilio reject if invalid
      true ->
        cleaned
    end
  end

  def to_e164(phone), do: to_string(phone)

  defp do_send(sid, token, from, to, body) do
    url = "https://api.twilio.com/2010-04-01/Accounts/#{sid}/Messages.json"

    case Req.post(url,
           form: [{"To", to}, {"From", from}, {"Body", body}],
           auth: {:basic, "#{sid}:#{token}"}
         ) do
      {:ok, %{status: status, body: resp}} when status in 200..299 ->
        # Log every successful send so journalctl shows the Twilio SID +
        # who it went to. Without this the rail is silent on success,
        # which makes "did the cron actually fire?" debugging painful.
        # Repro: 2026-06-07 leave-eve reminder — Twilio API showed
        # delivered, but no backend log line existed for the send, so
        # we couldn't confirm whether the cron path even called Twilio.
        Logger.info(
          "[SMS] Twilio accepted #{to} (sid=#{Map.get(resp, "sid", "?")}, status=#{Map.get(resp, "status", "?")})"
        )

        {:ok, resp}

      {:ok, %{status: status, body: resp}} ->
        Logger.error("Twilio error #{status}: #{inspect(resp)}")
        {:error, {:twilio_http, status, resp}}

      {:error, err} ->
        Logger.error("Twilio HTTP failure: #{inspect(err)}")
        {:error, err}
    end
  end
end
