defmodule Thn.Jds do
  @moduledoc """
  Job-description ingestion: take a PDF / DOCX / plain text and return a
  structured map of fields that maps onto the job-posting wizard.

  The two stages are independent:

    * `extract_text/2` — pure text extraction. PDFs go through `pdftotext`
      (poppler-utils, must be installed on the host). DOCX uses `:zip` +
      a regex sweep of `word/document.xml`. Plain text passes through.

    * `parse/1` — send the extracted text to Claude with a structured-output
      prompt and return the parsed JSON map. Falls back to `{:error, :not_configured}`
      if ANTHROPIC_API_KEY isn't set.
  """

  alias Thn.Anthropic

  @pdftotext_bin "pdftotext"
  @max_input_chars 30_000

  # Hard cap on DOCX decompressed size. Prevents zip-bombs where a 10 MB
  # uploaded .docx expands to gigabytes and OOMs the BEAM. Real Word docs
  # are < 5 MB even with images embedded.
  @max_docx_decompressed_bytes 50 * 1024 * 1024

  # ─── Public API ─────────────────────────────────────────────────────

  @doc """
  Extract plain text from a file (binary) given its mime type.

  Returns `{:ok, text}` or `{:error, reason}`. Truncates to ~30k chars so we
  never blow the Claude context.
  """
  def extract_text(binary, mime) when is_binary(binary) do
    cond do
      mime in ["application/pdf", "application/x-pdf"] -> extract_pdf(binary)
      mime in [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/msword"
      ] -> extract_docx(binary)
      mime in ["text/plain", "text/markdown"] -> {:ok, normalise(binary)}
      true -> {:error, {:unsupported_mime, mime}}
    end
  end

  @doc """
  Pass plain text directly (e.g. user pasted it into a textarea).
  """
  def from_text(text) when is_binary(text) do
    {:ok, normalise(text)}
  end

  @doc """
  Send extracted JD text to Claude and return the structured field map.

  Returns:
    * `{:ok, %{title: ..., description: ..., ...}}` on success
    * `{:error, :not_configured}` when ANTHROPIC_API_KEY is unset
    * `{:error, reason}` on extraction or API failure
  """
  def parse(text) when is_binary(text) do
    text = String.trim(text)
    cond do
      text == "" -> {:error, :empty_input}
      true ->
        case Anthropic.message(user_prompt(text), system: system_prompt(), max_tokens: 2048) do
          {:ok, raw} -> decode_response(raw)
          {:error, _} = err -> err
        end
    end
  end

  # ─── Text extraction ────────────────────────────────────────────────

  defp extract_pdf(binary) do
    tmp = Path.join(System.tmp_dir!(), "thn_jd_#{:erlang.unique_integer([:positive])}.pdf")

    try do
      File.write!(tmp, binary)

      case System.cmd(@pdftotext_bin, ["-layout", "-nopgbrk", tmp, "-"], stderr_to_stdout: true) do
        {text, 0} -> {:ok, normalise(text)}
        {output, code} -> {:error, {:pdftotext_failed, code, String.slice(output, 0, 200)}}
      end
    rescue
      e in ErlangError ->
        # Most common cause: pdftotext binary missing on the host.
        require Logger
        Logger.error("pdftotext invocation failed: #{inspect(e)}")
        {:error, :pdftotext_missing}
    after
      File.rm(tmp)
    end
  end

  defp extract_docx(binary) do
    # DOCX is a zip. Before unzipping to memory, inspect the central
    # directory and refuse anything that decompresses to > 50 MB — guards
    # against zip-bombs (a tiny zipped file expanding to GB).
    with :ok <- check_docx_size(binary),
         {:ok, files} <- :zip.unzip(binary, [:memory]) do
      case Enum.find(files, fn {name, _} -> name == ~c"word/document.xml" end) do
        {_, xml} ->
          text =
            xml
            |> to_string()
            # Treat </w:p> as paragraph break so we don't merge lines.
            |> String.replace(~r{</w:p>}, "\n")
            |> String.replace(~r{</w:tr>}, "\n")
            # Strip every remaining tag.
            |> String.replace(~r{<[^>]+>}, "")
            # Decode the handful of XML entities Word emits.
            |> String.replace("&amp;", "&")
            |> String.replace("&lt;", "<")
            |> String.replace("&gt;", ">")
            |> String.replace("&quot;", "\"")
            |> String.replace("&apos;", "'")

          {:ok, normalise(text)}

        nil ->
          {:error, :docx_no_body}
      end
    else
      {:error, :zip_bomb} -> {:error, :zip_bomb}
      {:error, reason} -> {:error, {:docx_unzip, reason}}
    end
  end

  # Use :zip.list_dir to peek at each entry's uncompressed size in the
  # central directory. Total > limit → refuse without decompressing.
  defp check_docx_size(binary) do
    case :zip.list_dir(binary) do
      {:ok, entries} ->
        total =
          Enum.reduce(entries, 0, fn entry, acc ->
            case entry do
              # zip_file record: {:zip_file, name, info, comment, offset, comp_size}
              # info is a file_info record where the 2nd element is the size.
              {:zip_file, _name, info, _comment, _offset, _comp_size} ->
                acc + elem(info, 1)
              _ ->
                acc
            end
          end)

        if total > @max_docx_decompressed_bytes do
          require Logger
          Logger.warning("Refused DOCX zip-bomb: decompressed=#{total} bytes")
          {:error, :zip_bomb}
        else
          :ok
        end

      {:error, _} = err ->
        err
    end
  end

  defp normalise(text) do
    text
    |> String.replace(~r/\r\n?/, "\n")
    |> String.replace(~r/[ \t]+/, " ")
    |> String.replace(~r/\n{3,}/, "\n\n")
    |> String.trim()
    |> String.slice(0, @max_input_chars)
  end

  # ─── Anthropic prompt + response parsing ────────────────────────────

  defp system_prompt do
    """
    You extract structured job-posting fields from raw job-description text.

    Return ONLY a single JSON object (no prose, no markdown fence). The object
    must have these keys (use null when a field isn't present in the text):

    {
      "title": "string — job role title, e.g. 'Sous Chef'",
      "hiring_type": "one of: 'internship', 'full_time', 'part_time', 'freelance'",
      "department_name": "string — department or function, e.g. 'Kitchen', 'Food & Beverage', 'Front Office'",
      "city_name": "string — city only, e.g. 'Mumbai'. Not state or country.",
      "location_text": "string — full location line if the JD has one (address, area, etc.)",
      "duration_label": "string — e.g. '3 months', '6 months', 'Ongoing'. Null for full_time.",
      "shift_timing": "one of: 'Morning (6 AM – 2 PM)', 'Afternoon (2 PM – 10 PM)', 'Night (10 PM – 6 AM)', 'General (9 AM – 6 PM)', 'Rotational Shifts', 'Flexible'. Null if not stated.",
      "weekly_off": "one of: 'Sunday', 'Monday', 'Saturday & Sunday', 'Rotational (1 day/week)', 'Rotational (2 days/week)', 'As per roster'. Null if not stated.",
      "salary_min": "integer monthly INR, e.g. 25000. Null if not stated.",
      "salary_max": "integer monthly INR. Null if not stated.",
      "openings": "integer, number of vacancies. Default 1 if not stated.",
      "experience_text": "string — experience requirement as stated, e.g. '2-3 years in casual dining' or 'Freshers welcome'",
      "description": "string — the full job description as cleaned HTML. Use <p>, <ul>, <li>, <strong> only. No styles, no scripts.",
      "requirements": "string — required skills / qualifications as cleaned HTML using <p>, <ul>, <li>, <strong>. Null if not separable from description."
    }

    Rules:
      - hiring_type: infer from context. Internship/trainee → 'internship'. Permanent → 'full_time'. Contract/project → 'freelance'. Otherwise 'full_time'.
      - Salaries: if the JD says "₹25k-30k" return 25000 and 30000. If a single number, set both to it. Strip "per month" / "/mo".
      - description: must be safe HTML, no <script>/<style>/<iframe>. Bullet points become <ul><li>.
      - Output MUST be valid JSON parseable by JSON.parse. Do not wrap in ```json fences.
    """
  end

  defp user_prompt(text) do
    """
    Extract the job posting fields from this JD text:

    ---
    #{text}
    ---
    """
  end

  defp decode_response(raw) do
    # Some models still wrap JSON in ```json fences despite instructions — strip.
    cleaned =
      raw
      |> String.replace(~r/^```(?:json)?\s*/i, "")
      |> String.replace(~r/\s*```$/, "")
      |> String.trim()

    case Jason.decode(cleaned) do
      {:ok, %{} = map} -> {:ok, sanitise(map)}
      {:error, _} = err ->
        require Logger
        Logger.error("JD parse: non-JSON from Claude: #{String.slice(raw, 0, 500)}")
        err
    end
  end

  # Conservative coercion + HTML sanitisation so the frontend gets
  # predictable shapes AND the AI-generated HTML can't carry XSS payloads
  # (prompt injection via a malicious JD could otherwise inject <script>,
  # <iframe>, onerror=… into description/requirements which we render with
  # dangerouslySetInnerHTML on the public job page).
  defp sanitise(map) do
    %{
      title: as_string(map["title"]),
      hiring_type: hiring_type(map["hiring_type"]),
      department_name: as_string(map["department_name"]),
      city_name: as_string(map["city_name"]),
      location_text: as_string(map["location_text"]),
      duration_label: as_string(map["duration_label"]),
      shift_timing: as_string(map["shift_timing"]),
      weekly_off: as_string(map["weekly_off"]),
      salary_min: as_int(map["salary_min"]),
      salary_max: as_int(map["salary_max"]),
      openings: as_int(map["openings"]) || 1,
      experience_text: as_string(map["experience_text"]),
      description: clean_html(map["description"]),
      requirements: clean_html(map["requirements"])
    }
  end

  # Allowlist: only the tags the WYSIWYG editor produces. Drops scripts,
  # iframes, style attrs, on* event handlers, javascript: URLs.
  defp clean_html(nil), do: nil
  defp clean_html(""), do: nil
  defp clean_html(html) when is_binary(html) do
    case HtmlSanitizeEx.basic_html(html) do
      "" -> nil
      cleaned -> cleaned
    end
  end
  defp clean_html(_), do: nil

  defp hiring_type(v) when v in ["internship", "full_time", "part_time", "freelance"], do: v
  defp hiring_type(_), do: "full_time"

  defp as_string(nil), do: nil
  defp as_string(""), do: nil
  defp as_string(s) when is_binary(s), do: s
  defp as_string(other), do: to_string(other)

  defp as_int(nil), do: nil
  defp as_int(n) when is_integer(n), do: n
  defp as_int(n) when is_float(n), do: trunc(n)
  defp as_int(s) when is_binary(s) do
    case Integer.parse(String.replace(s, ~r/[^\d-]/, "")) do
      {n, _} -> n
      :error -> nil
    end
  end
  defp as_int(_), do: nil
end
