defmodule Payroll.Mailer do
  @moduledoc """
  Sends transactional email via Resend (when RESEND_API_KEY is set), or logs
  the message to the console as a fallback. Lets us build the full invitation
  flow in dev without an external dependency, while production gets real
  email delivery.

  Public domain DNS verification needs to be done at resend.com once.
  """

  require Logger

  @from System.get_env("MAILER_FROM") || "Amigo's PayRoll <noreply@amigo.gg>"
  @reply_to System.get_env("MAILER_REPLY_TO")

  @doc """
  Sends an email. `opts` is a keyword list with:
    * `:to` (required) — `"name@example.com"` or `{"Name", "name@example.com"}`
    * `:subject` (required) — string
    * `:html` (optional) — HTML body
    * `:text` (optional) — plaintext body (used when html absent)

  Returns `{:ok, ...}` on success or `{:error, reason}` on failure.
  In dev with no API key configured, returns `{:ok, :logged}`.
  """
  def send(opts) do
    to = Keyword.fetch!(opts, :to)
    subject = Keyword.fetch!(opts, :subject)
    html = Keyword.get(opts, :html)
    text = Keyword.get(opts, :text)

    api_key = System.get_env("RESEND_API_KEY")

    if api_key in [nil, ""] do
      log_only(to, subject, html || text)
    else
      send_via_resend(api_key, to, subject, html, text)
    end
  end

  defp log_only(to, subject, body) do
    Logger.info("""
    [Mailer:LOG-ONLY] No RESEND_API_KEY set — would have sent:
      To:      #{inspect(to)}
      Subject: #{subject}
      Body:    #{String.slice(to_string(body), 0, 500)}
    """)

    {:ok, :logged}
  end

  defp send_via_resend(api_key, to, subject, html, text) do
    payload =
      %{
        "from" => @from,
        "to" => to_recipient_list(to),
        "subject" => subject
      }
      |> maybe_put("html", html)
      |> maybe_put("text", text)
      |> maybe_put("reply_to", @reply_to)

    case Req.post(
           "https://api.resend.com/emails",
           json: payload,
           headers: [{"authorization", "Bearer #{api_key}"}]
         ) do
      {:ok, %{status: status, body: body}} when status in 200..299 ->
        {:ok, body}

      {:ok, %{status: status, body: body}} ->
        Logger.error("Resend error #{status}: #{inspect(body)}")
        {:error, {:resend_error, status, body}}

      {:error, err} ->
        Logger.error("Resend HTTP failure: #{inspect(err)}")
        {:error, err}
    end
  end

  defp to_recipient_list(addr) when is_binary(addr), do: [addr]
  defp to_recipient_list({name, email}), do: ["#{name} <#{email}>"]
  defp to_recipient_list(list) when is_list(list), do: list

  defp maybe_put(map, _k, nil), do: map
  defp maybe_put(map, _k, ""), do: map
  defp maybe_put(map, k, v), do: Map.put(map, k, v)
end
