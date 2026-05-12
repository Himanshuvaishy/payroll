defmodule Payroll.SMS.Msg91 do
  @moduledoc """
  MSG91 Send SMS client (good for India: cheaper, requires DLT registration).

  Required env vars:
    * MSG91_AUTH_KEY
    * MSG91_SENDER_ID    (6-char DLT-approved sender ID, e.g. "AMIGOP")
    * MSG91_TEMPLATE_ID  (DLT-approved template id)
    * MSG91_ROUTE        (defaults to "4" — transactional)

  India numbers should be 10-digit (without +91). The client strips a leading
  "+91" or "91" if present.
  """

  require Logger

  def send(to_phone, body) do
    auth = System.get_env("MSG91_AUTH_KEY")
    sender = System.get_env("MSG91_SENDER_ID")
    template = System.get_env("MSG91_TEMPLATE_ID")
    route = System.get_env("MSG91_ROUTE") || "4"

    cond do
      auth in [nil, ""] -> {:error, :missing_auth_key}
      sender in [nil, ""] -> {:error, :missing_sender_id}
      template in [nil, ""] -> {:error, :missing_template_id}
      true -> do_send(auth, sender, template, route, normalize(to_phone), body)
    end
  end

  defp normalize(phone) do
    phone
    |> String.replace(~r/[\s\-()]/, "")
    |> String.replace_prefix("+91", "")
    |> String.replace_prefix("91", "")
    |> String.trim_leading("+")
  end

  defp do_send(auth, sender, template, route, to, body) do
    payload = %{
      "sender" => sender,
      "route" => route,
      "country" => "91",
      "DLT_TE_ID" => template,
      "sms" => [%{"message" => body, "to" => [to]}]
    }

    case Req.post("https://api.msg91.com/api/v2/sendsms",
           json: payload,
           headers: [{"authkey", auth}]
         ) do
      {:ok, %{status: status, body: resp}} when status in 200..299 ->
        {:ok, resp}

      {:ok, %{status: status, body: resp}} ->
        Logger.error("MSG91 error #{status}: #{inspect(resp)}")
        {:error, {:msg91_http, status, resp}}

      {:error, err} ->
        Logger.error("MSG91 HTTP failure: #{inspect(err)}")
        {:error, err}
    end
  end
end
