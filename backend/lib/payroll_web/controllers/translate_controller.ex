defmodule PayrollWeb.TranslateController do
  use PayrollWeb, :controller
  require Logger
  import Ecto.Query
  alias Payroll.Repo

  @langs %{
    "hi" => "Hindi (Devanagari script)",
    "bn" => "Bengali (Bangla script)",
    "en" => "English"
  }

  # gemini-2.5-flash-lite has a much higher free-tier quota than
  # gemini-2.5-flash (1500 req/day vs 20). Quality is fine for UI strings.
  @gemini_model "gemini-2.5-flash-lite"

  @doc """
  Translate a batch of UI strings via Gemini, persisting every successful
  result so the same string is never sent to the API twice.

  POST /api/v1/translate
  Body: %{"texts" => ["Sign in", "Welcome"], "target" => "hi"}
  → %{"translations" => %{"Sign in" => "साइन इन", "Welcome" => "स्वागत है"}}
  """
  def translate(conn, %{"texts" => texts, "target" => target})
      when is_list(texts) and is_binary(target) do
    cond do
      target == "en" or not Map.has_key?(@langs, target) ->
        json(conn, %{translations: identity(texts)})

      texts == [] ->
        json(conn, %{translations: %{}})

      true ->
        # Hard-cap to avoid abuse on huge payloads.
        texts =
          texts
          |> Enum.uniq()
          |> Enum.take(500)
          |> Enum.map(&String.slice(&1, 0, 500))

        # 1) Pull anything we've already translated and persisted before.
        cached = load_cached(target, texts)
        missing = Enum.reject(texts, &Map.has_key?(cached, &1))

        case missing do
          [] ->
            json(conn, %{translations: cached, cached: map_size(cached)})

          _ ->
            case System.get_env("GEMINI_API_KEY") do
              key when key in [nil, ""] ->
                json(conn,
                  translations: Map.merge(identity(missing), cached),
                  error: "no_api_key",
                  cached: map_size(cached)
                )

              api_key ->
                case call_gemini(api_key, missing, target) do
                  {:ok, fresh} ->
                    persist_cache(target, fresh)
                    combined = Map.merge(cached, fresh)
                    json(conn, %{translations: combined, cached: map_size(cached), fresh: map_size(fresh)})

                  {:error, reason} ->
                    Logger.warning("[Translate] Gemini failure: #{inspect(reason)}")

                    json(conn,
                      translations: Map.merge(identity(missing), cached),
                      error: inspect(reason),
                      cached: map_size(cached)
                    )
                end
            end
        end
    end
  end

  def translate(conn, _),
    do:
      conn
      |> put_status(:bad_request)
      |> json(%{error: "texts (list) and target (lang code) required"})

  defp identity(texts), do: Map.new(texts, fn t -> {t, t} end)

  # ---- Cache helpers ----

  defp hash(text), do: :crypto.hash(:sha256, text) |> Base.encode16(case: :lower)

  defp load_cached(target, texts) do
    hashes = Enum.map(texts, &hash/1)

    rows =
      from(t in "translations_cache",
        where: t.target_lang == ^target and t.source_hash in ^hashes,
        select: %{source: t.source_text, translation: t.translated_text}
      )
      |> Repo.all()

    Map.new(rows, fn %{source: s, translation: t} -> {s, t} end)
  end

  defp persist_cache(target, %{} = translations) when map_size(translations) == 0, do: :ok

  defp persist_cache(target, %{} = translations) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    rows =
      Enum.map(translations, fn {src, trans} ->
        %{
          target_lang: target,
          source_hash: hash(src),
          source_text: src,
          translated_text: trans,
          inserted_at: now
        }
      end)

    # on_conflict :nothing — if two requests race to translate the same string,
    # whichever lands first wins; we don't care which.
    Repo.insert_all("translations_cache", rows,
      on_conflict: :nothing,
      conflict_target: [:target_lang, :source_hash]
    )

    :ok
  end

  # ---- Gemini call ----

  defp call_gemini(api_key, texts, target) do
    lang_name = Map.fetch!(@langs, target)

    prompt = """
    You are translating a payroll/HR web app interface used by Indian SMB kitchen staff and admins.
    Translate each of the following English UI strings into #{lang_name}.
    Keep translations short, natural, and idiomatic — these are button labels, headings, and form text.
    Preserve any leading/trailing emoji and punctuation.
    Return ONLY a JSON array of translated strings, one per input, in the same order. No explanations.

    Input:
    #{Jason.encode!(texts)}
    """

    body = %{
      contents: [%{role: "user", parts: [%{text: prompt}]}],
      generationConfig: %{
        responseMimeType: "application/json",
        temperature: 0
      }
    }

    url = "https://generativelanguage.googleapis.com/v1beta/models/#{@gemini_model}:generateContent"

    case Req.post(url, json: body, headers: [{"x-goog-api-key", api_key}], receive_timeout: 30_000) do
      {:ok, %{status: 200, body: resp}} ->
        text =
          get_in(resp, [
            "candidates",
            Access.at(0),
            "content",
            "parts",
            Access.at(0),
            "text"
          ])

        case Jason.decode(text || "[]") do
          {:ok, arr} when is_list(arr) and length(arr) == length(texts) ->
            translations =
              Enum.zip(texts, arr)
              |> Enum.map(fn {orig, trans} -> {orig, to_string(trans)} end)
              |> Map.new()

            {:ok, translations}

          {:ok, _other} ->
            {:error, :length_mismatch}

          {:error, _} ->
            {:error, :json_decode}
        end

      {:ok, %{status: status, body: body}} ->
        {:error, {:http, status, body}}

      {:error, e} ->
        {:error, e}
    end
  end
end
