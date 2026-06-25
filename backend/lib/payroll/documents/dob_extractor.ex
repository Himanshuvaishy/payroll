defmodule Payroll.Documents.DobExtractor do
  @moduledoc """
  Reads the Date of Birth (and, when visible, the PAN number / Aadhaar
  last-4) off an uploaded identity document using Claude vision.

  Birthday greetings (see `Payroll.Birthdays`) need a reliable DOB for
  every employee. Rather than chase staff to hand-type it, we pull it
  from the PAN / Aadhaar scans they already uploaded to the Documents
  tab. Both cards print DOB:

    * PAN  — "Date of Birth  DD/MM/YYYY"
    * Aadhaar — "DOB: DD/MM/YYYY" or "Year of Birth: YYYY" (older cards)

  Strategy: hand the card image straight to Claude Haiku vision (the
  funded key, same provider order as the ATS resume extractor) and ask
  for a strict JSON object. Vision beats tesseract badly here — Aadhaar
  mixes Hindi + English and PAN uses a stylised font that wrecks OCR.

  Files live on the droplet's local disk under @uploads_root. Images go
  to the model as-is; PDFs are rasterised first via `pdftoppm` (already
  installed for the ATS OCR path).

  Best-effort: any failure (missing file, unreadable card, model
  unavailable) returns `{:error, reason}` so the caller can skip that
  employee rather than crash the batch.
  """

  require Logger

  alias Payroll.Documents.Document

  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"

  @system """
  You read Indian identity documents (PAN card, Aadhaar card) and return
  ONLY a strict JSON object. Never add prose, explanations, or markdown
  fences. If a field is not clearly visible, use null for that field.
  """

  @prompt """
  This image is an Indian PAN card or Aadhaar card. Extract:
    - "dob": the Date of Birth in strict ISO format "YYYY-MM-DD".
             Indian cards print it as DD/MM/YYYY — convert carefully
             (e.g. "07/11/2002" => "2002-11-07"). If only a Year of
             Birth is printed (some older Aadhaar), use "YYYY-01-01"
             and set "dob_year_only": true.
    - "pan": the 10-character PAN (e.g. "ABCDE1234F") if this is a PAN
             card, else null.
    - "aadhaar_last4": the last 4 digits of the Aadhaar number if this
             is an Aadhaar card, else null.

  Return ONLY this JSON shape:
  {"dob": "YYYY-MM-DD" or null, "dob_year_only": true/false, "pan": "..." or null, "aadhaar_last4": "1234" or null}
  """

  @doc """
  Extract identity fields from a `%Document{}` (must be kind "pan" or
  "aadhaar"). Returns:

    {:ok, %{dob: ~D[...] | nil, dob_year_only: bool, pan: str|nil, aadhaar_last4: str|nil}}
    {:error, reason}
  """
  def extract(%Document{kind: kind} = doc) when kind in ["pan", "aadhaar"] do
    with {:ok, {media_type, b64}} <- load_image(doc),
         {:ok, raw} <-
           Thn.Anthropic.message_with_images(@prompt, [{media_type, b64}],
             system: @system,
             max_tokens: 300
           ),
         {:ok, parsed} <- parse_json(raw) do
      {:ok, normalise(parsed)}
    end
  end

  def extract(%Document{kind: other}),
    do: {:error, {:unsupported_kind, other}}

  # ----- file -> base64 image -----

  defp load_image(%Document{path: path, mime: mime}) do
    full = Path.join(@uploads_root, String.replace_prefix(path, "/uploads/", ""))

    cond do
      not File.exists?(full) ->
        {:error, {:file_missing, full}}

      mime in ["image/jpeg", "image/png", "image/gif", "image/webp"] ->
        {:ok, {mime, full |> File.read!() |> Base.encode64()}}

      mime == "application/pdf" or String.ends_with?(full, ".pdf") ->
        rasterise_pdf(full)

      true ->
        {:error, {:unsupported_mime, mime}}
    end
  end

  # First page of the PDF -> PNG via pdftoppm, then base64.
  defp rasterise_pdf(pdf_path) do
    out_prefix = Path.join(System.tmp_dir!(), "dob_#{:erlang.unique_integer([:positive])}")

    case System.cmd("pdftoppm", [
           "-png",
           "-r",
           "200",
           "-f",
           "1",
           "-l",
           "1",
           "-singlefile",
           pdf_path,
           out_prefix
         ]) do
      {_, 0} ->
        png = out_prefix <> ".png"

        if File.exists?(png) do
          data = png |> File.read!() |> Base.encode64()
          File.rm(png)
          {:ok, {"image/png", data}}
        else
          {:error, :pdf_render_no_output}
        end

      {err, code} ->
        Logger.error("[DobExtractor] pdftoppm failed (#{code}): #{err}")
        {:error, {:pdf_render_failed, code}}
    end
  end

  # ----- response parsing -----

  defp parse_json(raw) when is_binary(raw) do
    cleaned =
      raw
      |> String.replace(~r/```json\s*/i, "")
      |> String.replace(~r/```/, "")
      |> String.trim()

    case Jason.decode(cleaned) do
      {:ok, map} when is_map(map) -> {:ok, map}
      _ -> {:error, {:bad_json, raw}}
    end
  end

  defp normalise(parsed) do
    %{
      dob: parse_date(parsed["dob"]),
      dob_year_only: parsed["dob_year_only"] == true,
      pan: clean_pan(parsed["pan"]),
      aadhaar_last4: clean_last4(parsed["aadhaar_last4"])
    }
  end

  defp parse_date(nil), do: nil

  defp parse_date(s) when is_binary(s) do
    case Date.from_iso8601(String.trim(s)) do
      {:ok, d} -> d
      _ -> nil
    end
  end

  defp parse_date(_), do: nil

  defp clean_pan(nil), do: nil

  defp clean_pan(s) when is_binary(s) do
    up = s |> String.trim() |> String.upcase()
    if Regex.match?(~r/^[A-Z]{5}[0-9]{4}[A-Z]$/, up), do: up, else: nil
  end

  defp clean_pan(_), do: nil

  defp clean_last4(nil), do: nil

  defp clean_last4(s) when is_binary(s) do
    digits = String.replace(s, ~r/\D/, "")
    if String.length(digits) >= 4, do: String.slice(digits, -4, 4), else: nil
  end

  defp clean_last4(n) when is_integer(n), do: clean_last4(Integer.to_string(n))
  defp clean_last4(_), do: nil
end
