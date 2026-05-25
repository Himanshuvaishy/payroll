defmodule Payroll.Notifications.FCM do
  @moduledoc """
  Firebase Cloud Messaging HTTP v1 client.

  Reads a service-account JSON file (path comes from
  FCM_SERVICE_ACCOUNT_PATH env var; defaults to
  /opt/payroll/firebase-service-account.json), mints a short-lived
  JWT, exchanges it for an OAuth access token, and POSTs FCM
  messages to /v1/projects/<project>/messages:send.

  Why hand-rolled JWT instead of a Joken/Goth dependency:
    * We only need RS256 with the service-account key — small
      surface, no rotation. Plain :public_key + :crypto + Jason
      gets us there in ~30 lines.
    * Avoids adding two dependencies (Joken + Goth) to the
      release for a single use-case.

  Cached access tokens (~1h TTL on Google's side) are kept in an
  Agent. First call mints; subsequent calls re-use until 60s
  before expiry.

  Usage:
      Payroll.Notifications.FCM.send(token, "Your shift starts in 15 min", "Check in via the app now.")
  """

  require Logger
  alias __MODULE__.TokenCache

  @oauth_scope "https://www.googleapis.com/auth/firebase.messaging"
  @oauth_token_url "https://oauth2.googleapis.com/token"
  @fcm_endpoint "https://fcm.googleapis.com/v1/projects/PROJECT_ID/messages:send"

  defmodule TokenCache do
    @moduledoc false
    use Agent

    def start_link(_), do: Agent.start_link(fn -> %{} end, name: __MODULE__)

    def get, do: Agent.get(__MODULE__, & &1)
    def put(token, exp), do: Agent.update(__MODULE__, fn _ -> %{token: token, exp: exp} end)
    def clear, do: Agent.update(__MODULE__, fn _ -> %{} end)
  end

  @doc """
  Send a push to one FCM token. Returns:
    * {:ok, :sent}          — FCM accepted the message
    * {:error, :unregistered} — token is dead; caller should drop it
    * {:error, :unconfigured} — FCM_SERVICE_ACCOUNT_PATH missing / unreadable
    * {:error, reason}      — anything else (transport, throttling, etc.)

  Title + body show as the OS notification. `data` is an optional
  map shipped as the data payload (string keys + values only —
  FCM's data payload is string-only).
  """
  def send(fcm_token, title, body, data \\ %{}) when is_binary(fcm_token) do
    with {:ok, sa} <- load_service_account(),
         {:ok, access_token} <- access_token(sa) do
      url =
        @fcm_endpoint
        |> String.replace("PROJECT_ID", sa["project_id"])

      payload = build_message(fcm_token, title, body, data)

      case Req.post(url,
             headers: [{"authorization", "Bearer " <> access_token}],
             json: payload,
             receive_timeout: 10_000
           ) do
        {:ok, %{status: 200}} ->
          {:ok, :sent}

        {:ok, %{status: 404}} ->
          # FCM convention: token is no longer valid
          {:error, :unregistered}

        {:ok, %{status: 401}} ->
          # Bad access token — bust the cache and let the caller retry
          TokenCache.clear()
          {:error, :auth_failed}

        {:ok, %{status: status, body: body}} ->
          Logger.error("[FCM] non-200 #{status}: #{inspect(body)}")
          {:error, {:fcm_status, status}}

        {:error, err} ->
          Logger.error("[FCM] transport error: #{inspect(err)}")
          {:error, err}
      end
    end
  end

  # ---------------- service account + JWT ----------------

  defp service_account_path do
    System.get_env("FCM_SERVICE_ACCOUNT_PATH") ||
      "/opt/payroll/firebase-service-account.json"
  end

  defp load_service_account do
    path = service_account_path()

    cond do
      not File.exists?(path) ->
        Logger.warning("[FCM] service account JSON not found at #{path}")
        {:error, :unconfigured}

      true ->
        case File.read(path) do
          {:ok, bin} ->
            case Jason.decode(bin) do
              {:ok, sa} -> {:ok, sa}
              {:error, e} -> {:error, {:bad_service_account_json, e}}
            end

          {:error, e} ->
            {:error, {:cannot_read_service_account, e}}
        end
    end
  end

  defp access_token(sa) do
    case TokenCache.get() do
      %{token: t, exp: exp} when is_binary(t) ->
        now = System.system_time(:second)

        if exp - now > 60 do
          {:ok, t}
        else
          mint_access_token(sa)
        end

      _ ->
        mint_access_token(sa)
    end
  end

  defp mint_access_token(sa) do
    case Req.post(@oauth_token_url,
           form: [
             grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
             assertion: build_jwt(sa)
           ],
           receive_timeout: 10_000
         ) do
      {:ok, %{status: 200, body: %{"access_token" => token, "expires_in" => exp_in}}} ->
        TokenCache.put(token, System.system_time(:second) + exp_in)
        {:ok, token}

      {:ok, %{status: s, body: b}} ->
        Logger.error("[FCM] oauth #{s}: #{inspect(b)}")
        {:error, {:oauth_failed, s}}

      {:error, e} ->
        {:error, e}
    end
  end

  # ---------------- JWT (RS256) ----------------

  # Builds + signs a short-lived JWT in the format Google's OAuth
  # endpoint expects for service-account auth. Header is fixed
  # ({alg: RS256, typ: JWT}); claims set iss/scope/aud/iat/exp.
  defp build_jwt(sa) do
    now = System.system_time(:second)

    header =
      %{"alg" => "RS256", "typ" => "JWT"}
      |> Jason.encode!()
      |> Base.url_encode64(padding: false)

    claims =
      %{
        "iss" => sa["client_email"],
        "scope" => @oauth_scope,
        "aud" => @oauth_token_url,
        "iat" => now,
        "exp" => now + 3600
      }
      |> Jason.encode!()
      |> Base.url_encode64(padding: false)

    signing_input = header <> "." <> claims
    signature = sign_rs256(signing_input, sa["private_key"])
    signature_b64 = Base.url_encode64(signature, padding: false)

    signing_input <> "." <> signature_b64
  end

  defp sign_rs256(data, pem) do
    [entry] = :public_key.pem_decode(pem)
    private_key = :public_key.pem_entry_decode(entry)
    :public_key.sign(data, :sha256, private_key)
  end

  # ---------------- payload ----------------

  defp build_message(token, title, body, data) when is_map(data) do
    # data values must be strings — FCM rejects nested types or
    # non-string scalars in the data payload.
    string_data =
      data
      |> Map.new(fn {k, v} -> {to_string(k), to_string(v)} end)

    %{
      "message" => %{
        "token" => token,
        "notification" => %{
          "title" => title,
          "body" => body
        },
        "data" => string_data,
        "android" => %{
          # Show as a high-priority heads-up notification so it
          # survives Indian-Android battery optimisation more often.
          "priority" => "HIGH",
          "notification" => %{
            "channel_id" => "amigo_payroll_alerts",
            "default_sound" => true,
            "default_vibrate_timings" => true
          }
        }
      }
    }
  end
end
