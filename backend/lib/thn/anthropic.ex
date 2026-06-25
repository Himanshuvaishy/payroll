defmodule Thn.Anthropic do
  @moduledoc """
  Thin wrapper around the Anthropic Messages API. Used by Thn.Jds to extract
  structured fields from job descriptions.

  Gated on the ANTHROPIC_API_KEY env var — calling without it returns
  `{:error, :not_configured}` instead of raising, so the feature degrades
  gracefully on environments that haven't been provisioned with a key.

  Uses Claude Haiku 4.5 by default for low cost (~$0.001-0.005 per JD).
  Switch the `:model` opt to upgrade.
  """

  @api_url "https://api.anthropic.com/v1/messages"
  @api_version "2023-06-01"
  @default_model "claude-haiku-4-5"
  @default_max_tokens 2048
  @default_timeout_ms 60_000

  @doc """
  Send a single user message and return the text content from Claude.

  Opts:
    * `:system`     — system prompt string (recommended for structured output)
    * `:model`      — model id (default: claude-haiku-4-5)
    * `:max_tokens` — token cap (default: 2048)
    * `:timeout_ms` — HTTP timeout (default: 60_000)
  """
  def message(user_text, opts \\ []) when is_binary(user_text) do
    case api_key() do
      nil ->
        {:error, :not_configured}

      key ->
        body = %{
          model: opts[:model] || @default_model,
          max_tokens: opts[:max_tokens] || @default_max_tokens,
          system: opts[:system],
          messages: [%{role: "user", content: user_text}]
        }
        |> Enum.reject(fn {_, v} -> is_nil(v) end)
        |> Map.new()

        headers = [
          {"x-api-key", key},
          {"anthropic-version", @api_version},
          {"content-type", "application/json"}
        ]

        req_opts = [
          json: body,
          headers: headers,
          receive_timeout: opts[:timeout_ms] || @default_timeout_ms,
          retry: :transient,
          max_retries: 2
        ]

        case Req.post(@api_url, req_opts) do
          {:ok, %Req.Response{status: 200, body: %{"content" => content}}} ->
            text = content |> Enum.map(& &1["text"]) |> Enum.join("\n") |> String.trim()
            {:ok, text}

          {:ok, %Req.Response{status: status, body: body}} ->
            require Logger
            Logger.error("Anthropic API #{status}: #{inspect(body)}")
            {:error, {:api_error, status, body}}

          {:error, reason} ->
            require Logger
            Logger.error("Anthropic HTTP failure: #{inspect(reason)}")
            {:error, {:transport, reason}}
        end
    end
  end

  @doc """
  Like `message/2` but the user turn carries one or more images plus a
  text instruction — used for vision tasks (e.g. reading the DOB off a
  PAN / Aadhaar card scan).

  `images` is a list of `{media_type, base64_data}` tuples, where
  media_type is one of "image/jpeg" "image/png" "image/gif" "image/webp".

  Same return contract + key-gating as `message/2`.
  """
  def message_with_images(user_text, images, opts \\ [])
      when is_binary(user_text) and is_list(images) do
    case api_key() do
      nil ->
        {:error, :not_configured}

      key ->
        image_blocks =
          Enum.map(images, fn {media_type, b64} ->
            %{
              type: "image",
              source: %{type: "base64", media_type: media_type, data: b64}
            }
          end)

        content = image_blocks ++ [%{type: "text", text: user_text}]

        body =
          %{
            model: opts[:model] || @default_model,
            max_tokens: opts[:max_tokens] || @default_max_tokens,
            system: opts[:system],
            messages: [%{role: "user", content: content}]
          }
          |> Enum.reject(fn {_, v} -> is_nil(v) end)
          |> Map.new()

        headers = [
          {"x-api-key", key},
          {"anthropic-version", @api_version},
          {"content-type", "application/json"}
        ]

        req_opts = [
          json: body,
          headers: headers,
          receive_timeout: opts[:timeout_ms] || @default_timeout_ms,
          retry: :transient,
          max_retries: 2
        ]

        case Req.post(@api_url, req_opts) do
          {:ok, %Req.Response{status: 200, body: %{"content" => content}}} ->
            text = content |> Enum.map(& &1["text"]) |> Enum.join("\n") |> String.trim()
            {:ok, text}

          {:ok, %Req.Response{status: status, body: body}} ->
            require Logger
            Logger.error("Anthropic vision API #{status}: #{inspect(body)}")
            {:error, {:api_error, status, body}}

          {:error, reason} ->
            require Logger
            Logger.error("Anthropic vision HTTP failure: #{inspect(reason)}")
            {:error, {:transport, reason}}
        end
    end
  end

  defp api_key, do: System.get_env("ANTHROPIC_API_KEY")
end
