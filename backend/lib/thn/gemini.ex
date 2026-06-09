defmodule Thn.Gemini do
  @moduledoc """
  Thin wrapper around the Google Gemini Generative Language API.
  Free tier (1500 req/day, no card required) — used for the AI
  Auto-Articulate notes polishing on the ATS Pipeline + applicant
  detail page after Anthropic's pay-as-you-go model was a friction
  for the kitchen SMB rollout. Repro: Divya/Himanshu 2026-06-09.

  Gated on the GEMINI_API_KEY env var — returns {:error,
  :not_configured} when absent so the feature degrades gracefully.

  Uses gemini-2.5-flash by default — fast + free + good at short
  text-rewrite tasks (which is all we need for HR notes). 2.5-flash
  is the current default free-tier model; new personal AI Studio
  projects don't get free quota on gemini-2.0-flash anymore (Google
  moved the free tier forward 2026-Q1). Verified live with Himanshu's
  key on 2026-06-09.
  """

  @default_model "gemini-2.5-flash"
  @default_max_tokens 1024
  @default_timeout_ms 60_000

  @doc """
  Send a single user message and return the text from Gemini.

  Opts:
    * `:system`     — system prompt string (sent as systemInstruction)
    * `:model`      — model id (default: gemini-2.0-flash)
    * `:max_tokens` — max output tokens (default: 1024)
    * `:timeout_ms` — HTTP timeout (default: 60_000)
  """
  def message(user_text, opts \\ []) when is_binary(user_text) do
    case api_key() do
      nil ->
        {:error, :not_configured}

      key ->
        model = opts[:model] || @default_model
        url =
          "https://generativelanguage.googleapis.com/v1beta/models/#{model}:generateContent?key=#{key}"

        # Gemini wants the system prompt under systemInstruction and
        # the user message under contents. generationConfig caps the
        # output length so a runaway model can't burn through quota.
        body =
          %{
            "contents" => [%{"parts" => [%{"text" => user_text}]}],
            "generationConfig" => %{
              "maxOutputTokens" => opts[:max_tokens] || @default_max_tokens,
              "temperature" => 0.3
            }
          }
          |> add_system(opts[:system])

        req_opts = [
          json: body,
          headers: [{"content-type", "application/json"}],
          receive_timeout: opts[:timeout_ms] || @default_timeout_ms,
          retry: :transient,
          max_retries: 2
        ]

        case Req.post(url, req_opts) do
          {:ok, %Req.Response{status: 200, body: %{"candidates" => candidates}}}
          when is_list(candidates) and candidates != [] ->
            text =
              candidates
              |> Enum.flat_map(fn c ->
                case c do
                  %{"content" => %{"parts" => parts}} when is_list(parts) ->
                    Enum.map(parts, &(&1["text"] || ""))

                  _ ->
                    []
                end
              end)
              |> Enum.join("\n")
              |> String.trim()

            {:ok, text}

          {:ok, %Req.Response{status: 200, body: body}} ->
            require Logger
            Logger.warning("[Gemini] 200 but no candidates: #{inspect(body)}")
            {:error, {:api_error, 200, body}}

          {:ok, %Req.Response{status: status, body: body}} ->
            require Logger
            Logger.error("[Gemini] API #{status}: #{inspect(body)}")
            {:error, {:api_error, status, body}}

          {:error, reason} ->
            require Logger
            Logger.error("[Gemini] HTTP failure: #{inspect(reason)}")
            {:error, {:transport, reason}}
        end
    end
  end

  defp add_system(body, nil), do: body
  defp add_system(body, ""), do: body

  defp add_system(body, sys) when is_binary(sys) do
    Map.put(body, "systemInstruction", %{"parts" => [%{"text" => sys}]})
  end

  defp api_key, do: System.get_env("GEMINI_API_KEY")
end
