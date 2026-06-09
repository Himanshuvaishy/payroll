defmodule ThnWeb.Employer.AiController do
  @moduledoc """
  Small AI helpers for the ATS — currently the "Auto-Articulate" button
  on the Pipeline notes modal. Takes the admin's rough-English notes
  ("he didnt come for trail bad attitude") and returns polished
  professional notes Divya can paste into a payroll record without
  re-typing.

  Anthropic Haiku is the cheapest model and more than enough for this
  rewrite task. Gated on ANTHROPIC_API_KEY — degrades to {:error,
  :not_configured} which the frontend surfaces as "AI polish is not
  configured yet" so HR knows to ask the dev to set up the key.
  """
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Anthropic, Gemini}
  require Logger

  @polish_system """
  You are a professional recruiter assistant. The user will give you a
  raw, often rough-English note from an HR person about a candidate.
  Your job: polish it into clear, professional English while preserving
  EVERY fact and detail the user provided. Do NOT add new facts.

  Rules:
  - Output ONLY the polished note text. No preface, no "Here is the
    polished version", no quotation marks around the result.
  - Keep it concise — same length or shorter than the input.
  - Fix grammar, spelling, capitalization.
  - Preserve any stage/date tags the user typed (e.g. "[2026-06-09 ·
    Trial Scheduled]") verbatim at the start of the line.
  - If the input has multiple paragraphs / log entries, preserve them
    as separate paragraphs.
  - If the input is empty or pure whitespace, return an empty string.
  """

  def polish_text(conn, %{"text" => text}) when is_binary(text) do
    trimmed = String.trim(text)

    cond do
      trimmed == "" ->
        json(conn, %{polished: ""})

      String.length(trimmed) > 4000 ->
        conn
        |> put_status(:bad_request)
        |> json(%{error: "text_too_long", message: "Notes capped at 4000 chars."})

      true ->
        case call_ai(trimmed) do
          {:ok, polished} ->
            json(conn, %{polished: String.trim(polished)})

          {:error, :not_configured} ->
            conn
            |> put_status(:service_unavailable)
            |> json(%{
              error: "ai_not_configured",
              message:
                "AI polish isn't configured on this server. " <>
                  "Ask the dev to set GEMINI_API_KEY (free tier) or ANTHROPIC_API_KEY."
            })

          {:error, reason} ->
            Logger.warning("[AiController.polish_text] AI failed: #{inspect(reason)}")

            conn
            |> put_status(:bad_gateway)
            |> json(%{error: "ai_failed", message: "AI request failed — please try again."})
        end
    end
  end

  # Provider selection — Gemini (free tier, no card) preferred while
  # the Amigo Anthropic workspace is on Evaluation access ($0 balance).
  # Anthropic remains a fallback so flipping back is one $5 credit
  # purchase away — no code change needed. Himanshu 2026-06-09 — chose
  # Gemini free path because polish volume (~50 calls/day) fits
  # comfortably inside 1500/day quota with zero cost.
  defp call_ai(text) do
    cond do
      System.get_env("GEMINI_API_KEY") not in [nil, ""] ->
        Gemini.message(text, system: @polish_system, max_tokens: 1024)

      System.get_env("ANTHROPIC_API_KEY") not in [nil, ""] ->
        Anthropic.message(text, system: @polish_system, max_tokens: 1024)

      true ->
        {:error, :not_configured}
    end
  end

  def polish_text(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "text_required"})
end
