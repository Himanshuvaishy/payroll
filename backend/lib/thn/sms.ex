defmodule Thn.Sms do
  @moduledoc "Thin wrapper around the Twilio Messages REST API (ported from TSH)."

  @api_root "https://api.twilio.com/2010-04-01"

  @spec send(String.t(), String.t()) :: {:ok, map} | {:error, term}
  def send(to, body) do
    with {:ok, sid} <- env("TWILIO_ACCOUNT_SID"),
         {:ok, token} <- env("TWILIO_AUTH_TOKEN"),
         {:ok, from} <- env("TWILIO_FROM_NUMBER") do
      url = "#{@api_root}/Accounts/#{sid}/Messages.json"
      auth = "Basic " <> Base.encode64("#{sid}:#{token}")
      form = URI.encode_query(%{"To" => to, "From" => from, "Body" => body})

      headers = [
        {~c"Authorization", String.to_charlist(auth)},
        {~c"Content-Type", ~c"application/x-www-form-urlencoded"}
      ]

      case :httpc.request(
             :post,
             {String.to_charlist(url), headers, ~c"application/x-www-form-urlencoded",
              String.to_charlist(form)},
             [{:ssl, [verify: :verify_none]}],
             []
           ) do
        {:ok, {{_, status, _}, _resp_headers, resp_body}} when status in 200..299 ->
          {:ok, %{status: status, body: to_string(resp_body)}}

        {:ok, {{_, status, _}, _resp_headers, resp_body}} ->
          {:error, %{status: status, body: to_string(resp_body)}}

        {:error, reason} ->
          {:error, reason}
      end
    end
  end

  defp env(key) do
    case System.get_env(key) do
      nil -> {:error, "missing env #{key}"}
      "" -> {:error, "empty env #{key}"}
      val -> {:ok, val}
    end
  end
end
