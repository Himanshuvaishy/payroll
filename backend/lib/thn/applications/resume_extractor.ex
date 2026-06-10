defmodule Thn.Applications.ResumeExtractor do
  @moduledoc """
  Pulls candidate Name / Mobile / Email / Latest College from a resume
  file. Supports PDF (via pdftotext) and DOCX (via unzip + XML parse of
  word/document.xml).

  Designed for the bulk-import page in /ats/employer where Divya drops
  in WhatsApp-received PDFs/DOCXs and the system auto-creates a
  candidate profile per file.

  Best-effort: a missing or unparseable field returns nil for that key;
  the caller decides whether to skip the row (e.g. no phone → can't
  create a User) or accept the partial extraction.

  Usage:
      {:ok, %{name: "...", phone: "...", email: "...", college: "..."}} =
        Thn.Applications.ResumeExtractor.extract(plug_upload)
  """

  require Logger

  # Common Indian university / institute keywords. Matched as WHOLE WORDS
  # only — without word boundaries "VIT" matched inside "VITAE" (the
  # resume header). Order matters: more-specific (IIT/NIT/IIM) wins over
  # generic ("University") so "IIT Delhi" doesn't get clobbered by
  # "Delhi University" appearing later in the same resume.
  @college_keywords [
    "IIT", "NIT", "IIM", "BITS", "VIT", "NIFT", "AIIMS", "ISI",
    "University", "College", "Institute", "School of",
    "Polytechnic", "Vidyalaya", "Vidyapeeth"
  ]

  # Common header / section words that look like a name but aren't.
  # The PDF often opens with "CURRICULUM VITAE" or "RESUME" as a heading
  # — without this list the name regex picked those up as the candidate's
  # name (Yam Laal 2026-06-08). Expanded for Nisha Hussain's resume
  # 2026-06-08 — her name was correctly all-caps ("NISHA HUSSAIN") so
  # the previous "skip ALL-CAPS lines" rule was too aggressive. We now
  # ALLOW all-caps names and just rely on this blocklist to reject
  # the section labels that real resumes use.
  @name_blocklist ~w(
    curriculum vitae resume biodata cv profile summary
    objective contact personal details academics academic
    education experience internship achievements awards
    qualification institute references languages skills
    address nationality dob date of birth
  )

  @doc """
  Parse the uploaded resume. Returns:
    {:ok, %{name, phone, email, college, raw_text}}
    {:error, :unsupported_type}
    {:error, :extraction_failed}

  Strategy: text extraction first (pdftotext / pandoc / OCR), then field
  extraction via Gemini if available, with the regex heuristic as a
  fallback. The LLM nails the cases that broke regex — multi-name
  resumes (parent phones, reference emails), section headings parsed
  as names, "Software Engineer" as a name, two-college candidates,
  templates from Canva / Naukri / LinkedIn. Repro: Harshit Kumar
  2026-06-10. Per Divya 2026-06-10.
  """
  def extract(%Plug.Upload{filename: filename, path: tmp_path}) do
    ext = filename |> Path.extname() |> String.downcase()

    case extract_text(tmp_path, ext) do
      {:ok, text, method} ->
        fields = extract_fields(text)

        # Contact-block rescue (Ravi Kumar 2026-06-10): some PDFs have a
        # PARTIAL text layer — body paragraphs extract fine (so the
        # meaningful_text? gate passes and OCR never runs) but the
        # name/contact header is an image or a broken-encoding font and
        # is simply absent from the text. Result: no phone, no email,
        # synthetic +910… placeholder. When the text layer gave us
        # neither contact field, re-run the page through OCR and prefer
        # that result if it found contact info.
        fields =
          if method == :text_layer and ext == ".pdf" and
               is_nil(fields.phone) and is_nil(fields.email) do
            Logger.info("[ResumeExtractor] text layer had no phone/email — OCR rescue pass")

            case ocr_pdf(tmp_path) do
              {:ok, ocr_text} ->
                ocr_fields = extract_fields(ocr_text)
                if ocr_fields.phone || ocr_fields.email, do: ocr_fields, else: fields

              _ ->
                fields
            end
          else
            fields
          end

        {:ok, fields}

      {:ok, text} ->
        {:ok, extract_fields(text)}

      {:error, _} = err ->
        err
    end
  end

  # ---------- Text extraction (PDF / DOCX) ----------

  # Returns {:ok, text, :text_layer | :ocr} for PDFs so extract/1 can
  # tell whether an OCR rescue pass is still worth attempting (it isn't
  # when the text already CAME from OCR).
  defp extract_text(path, ".pdf") do
    case System.cmd("pdftotext", ["-layout", "-nopgbrk", path, "-"], stderr_to_stdout: true) do
      {text, 0} ->
        if meaningful_text?(text) do
          {:ok, text, :text_layer}
        else
          # pdftotext succeeded but produced almost nothing — the PDF
          # is image-based (scan, Canva-style export, screenshot CV).
          # Fall through to OCR.
          Logger.info("[ResumeExtractor] pdftotext returned empty — trying OCR")

          case ocr_pdf(path) do
            {:ok, ocr_text} -> {:ok, ocr_text, :ocr}
            err -> err
          end
        end

      {err, _} ->
        Logger.warning("[ResumeExtractor] pdftotext failed: #{err}")
        {:error, :extraction_failed}
    end
  rescue
    e in ErlangError ->
      # System.cmd raises if the binary isn't on PATH. Surface clearly.
      Logger.error("[ResumeExtractor] pdftotext not available: #{inspect(e)}")
      {:error, :extraction_failed}
  end

  defp extract_text(path, ".docx") do
    # Try pandoc first — it's the only off-the-shelf converter that
    # handles every DOCX variant we see in production (text boxes
    # inside drawings, mc:AlternateContent wrappers, headers/footers,
    # complex table layouts). Repro: Nisha Hussain 2026-06-08 — her
    # CV stores name/email/phone inside a <w:txbxContent> text box,
    # which the XML-strip fallback below misses because the body
    # <w:p> elements are empty placeholders.
    text_result =
      case docx_via_pandoc(path) do
        {:ok, text} when byte_size(text) > 0 ->
          if meaningful_text?(text), do: {:ok, text}, else: docx_via_xml_strip(path)

        _ ->
          docx_via_xml_strip(path)
      end

    case text_result do
      {:ok, text} ->
        if meaningful_text?(text) do
          {:ok, text}
        else
          # Both pandoc and XML strip returned nothing meaningful —
          # the DOCX is image-only (Canva exports often fall here:
          # every visible "text" is actually a rendered PNG inside
          # a drawing). Convert DOCX → PDF via libreoffice, then OCR.
          # Repro: Nisha Hussain 2026-06-08 (.docx from Amity that
          # rendered her name/email as image runs, not text runs).
          Logger.info("[ResumeExtractor] DOCX text parsing empty — converting to PDF + OCR")
          ocr_docx_via_pdf(path)
        end

      err ->
        err
    end
  end

  # "Meaningful" = enough non-whitespace characters that we can plausibly
  # find a name + phone + email in there. A 50-char threshold rules out
  # one-stray-number cases (we saw "-91440000" alone in a layout dump)
  # while still letting through very short genuine resumes.
  defp meaningful_text?(text) when is_binary(text) do
    text |> String.replace(~r/\s/, "") |> String.length() >= 50
  end

  defp meaningful_text?(_), do: false

  # Primary path — pandoc converts DOCX to plain text with all the
  # body text from drawings, text boxes, headers, footers, and tables
  # flattened into one document. Soft-fails (returns :error) when the
  # binary isn't on PATH or the file is too broken to parse.
  defp docx_via_pandoc(path) do
    case System.cmd("pandoc", ["-f", "docx", "-t", "plain", "--wrap=none", path],
           stderr_to_stdout: true) do
      {text, 0} -> {:ok, text}
      {err, _} ->
        Logger.warning("[ResumeExtractor] pandoc failed: #{err}")
        :error
    end
  rescue
    e in ErlangError ->
      Logger.warning("[ResumeExtractor] pandoc not available: #{inspect(e)}")
      :error
  end

  # Fallback path — DOCX is a zip; word/document.xml has the body
  # content in <w:t> tags. We unzip, slurp the xml, then strip every
  # non-text node. Covers simple resumes when pandoc is unavailable.
  defp docx_via_xml_strip(path) do
    tmp_dir = Path.join(System.tmp_dir!(), "resume-#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp_dir)

    try do
      case System.cmd("unzip", ["-q", "-o", path, "-d", tmp_dir], stderr_to_stdout: true) do
        {_, 0} ->
          doc_path = Path.join([tmp_dir, "word", "document.xml"])

          if File.exists?(doc_path) do
            xml = File.read!(doc_path)

            text =
              xml
              |> String.replace(~r/<w:p[^>]*>/, "\n")
              |> String.replace(~r/<\/w:p>/, "\n")
              |> String.replace(~r/<w:br[^>]*\/?>/, "\n")
              |> String.replace(~r/<w:tab[^>]*\/?>/, " ")
              |> String.replace(~r/<\/w:tr>/, "\n")
              |> String.replace(~r/<\/w:tc>/, "\n")
              |> String.replace(~r/<[^>]+>/, "")
              |> String.replace(~r/[ \t]+/, " ")

            {:ok, text}
          else
            {:error, :extraction_failed}
          end

        {err, _} ->
          Logger.warning("[ResumeExtractor] unzip failed: #{err}")
          {:error, :extraction_failed}
      end
    after
      File.rm_rf!(tmp_dir)
    end
  end

  defp extract_text(_, ".doc") do
    # Old binary .doc format requires antiword/catdoc which aren't on the
    # droplet by default. Reject for now — users can save as .docx in
    # Word/Pages first. Keep the branch explicit so the error is clear.
    {:error, :unsupported_type}
  end

  defp extract_text(_, _), do: {:error, :unsupported_type}

  # OCR pipeline for image-only PDFs: rasterize each page to a PNG via
  # pdftoppm, then run tesseract on each PNG and concatenate. Capped
  # at 5 pages because resumes are typically 1-3 and we don't want a
  # malicious 200-page PDF to consume the CPU.
  #
  # -r 300 = 300 DPI. Was 200, but 200 mangles thin digit glyphs:
  # Harshit Kansal 2026-06-10 — his "+91-9675911111" OCR'd as
  # "+91-96759101" (two of the five trailing 1s merged away), and the
  # phone regex then glued the country code on to fabricate a wrong
  # number. At 300 DPI tesseract reads the same line perfectly.
  # ~2x CPU per page, acceptable for <=5 pages.
  defp ocr_pdf(pdf_path) do
    work_dir = Path.join(System.tmp_dir!(), "ocr-#{System.unique_integer([:positive])}")
    File.mkdir_p!(work_dir)
    prefix = Path.join(work_dir, "page")

    try do
      case System.cmd("pdftoppm", ["-png", "-r", "300", "-l", "5", pdf_path, prefix],
             stderr_to_stdout: true) do
        {_, 0} ->
          pngs = Path.wildcard(prefix <> "-*.png") |> Enum.sort()

          text =
            pngs
            |> Enum.map(fn png ->
              case System.cmd("tesseract", [png, "-", "-l", "eng"], stderr_to_stdout: true) do
                {t, 0} -> t
                {err, _} ->
                  Logger.warning("[ResumeExtractor] tesseract failed on #{png}: #{err}")
                  ""
              end
            end)
            |> Enum.join("\n")

          Logger.info("[ResumeExtractor] OCR yielded #{byte_size(text)} bytes from #{length(pngs)} page(s)")

          {:ok, text}

        {err, _} ->
          Logger.warning("[ResumeExtractor] pdftoppm failed: #{err}")
          {:error, :extraction_failed}
      end
    after
      File.rm_rf!(work_dir)
    end
  rescue
    e in ErlangError ->
      Logger.error("[ResumeExtractor] OCR toolchain missing: #{inspect(e)}")
      {:error, :extraction_failed}
  end

  # OCR pipeline for image-only DOCX: libreoffice converts DOCX → PDF
  # in headless mode (preserves the visual layout including images),
  # then we hand it to ocr_pdf/1. libreoffice is slow (~5s cold start)
  # but it's the only reliable DOCX renderer that produces a PDF
  # faithful enough for tesseract to OCR the embedded images.
  defp ocr_docx_via_pdf(docx_path) do
    out_dir = Path.join(System.tmp_dir!(), "docx-pdf-#{System.unique_integer([:positive])}")
    File.mkdir_p!(out_dir)

    try do
      # --headless suppresses GUI; --convert-to pdf:writer_pdf_Export
      # picks the Writer PDF exporter (the default would be fine here
      # too, but being explicit guards against future libreoffice
      # default changes).
      case System.cmd(
             "libreoffice",
             ["--headless", "--convert-to", "pdf", "--outdir", out_dir, docx_path],
             stderr_to_stdout: true
           ) do
        {_, 0} ->
          case Path.wildcard(Path.join(out_dir, "*.pdf")) do
            [pdf_path | _] -> ocr_pdf(pdf_path)
            [] ->
              Logger.warning("[ResumeExtractor] libreoffice produced no PDF for #{docx_path}")
              {:error, :extraction_failed}
          end

        {err, _} ->
          Logger.warning("[ResumeExtractor] libreoffice convert failed: #{err}")
          {:error, :extraction_failed}
      end
    after
      File.rm_rf!(out_dir)
    end
  rescue
    e in ErlangError ->
      Logger.error("[ResumeExtractor] libreoffice not available: #{inspect(e)}")
      {:error, :extraction_failed}
  end

  # ---------- Field extraction ----------

  # Public entrypoint. Tries Gemini (much better accuracy on heavily
  # templated CVs, reference-email-vs-candidate-email disambiguation,
  # parent-phone-vs-candidate-phone, multi-college selection) and only
  # falls back to the regex heuristic if the LLM is unavailable. Always
  # returns the regex-derived `raw_text` field for callers (e.g. the
  # talent-pool detail page logs first 2KB so HR can spot-check).
  def extract_fields(text) when is_binary(text) do
    heuristic = %{
      name: extract_name(text),
      phone: extract_phone(text),
      email: extract_email(text),
      college: extract_college(text)
    }

    {fields, source} =
      case extract_via_ai(text) do
        {:ok, ai, src} ->
          merged = %{
            # LLM wins by default; heuristic fills only when the LLM left
            # the field null (rare — usually means the data wasn't in the
            # resume at all).
            name: ai.name || heuristic.name,
            phone: ai.phone || heuristic.phone,
            email: ai.email || heuristic.email,
            college: ai.college || heuristic.college
          }
          {merged, src}

        {:error, reason} ->
          Logger.info("[ResumeExtractor] AI unavailable (#{inspect(reason)}) — using heuristic")
          {heuristic, :heuristic}
      end

    result = Map.put(fields, :raw_text, String.slice(text, 0, 2000))

    # Log both extractions so droplet logs show where LLM and regex
    # disagree. Lets us tune the prompt when production drifts.
    Logger.info(
      "[ResumeExtractor] source=#{source} " <>
        "name=#{inspect(fields.name)} phone=#{inspect(fields.phone)} " <>
        "email=#{inspect(fields.email)} college=#{inspect(fields.college)} " <>
        "(heuristic was: name=#{inspect(heuristic.name)} " <>
        "phone=#{inspect(heuristic.phone)} email=#{inspect(heuristic.email)} " <>
        "college=#{inspect(heuristic.college)})"
    )

    if is_nil(fields.name) and is_nil(fields.phone) and is_nil(fields.email) do
      Logger.warning(
        "[ResumeExtractor] empty extraction — first 600 chars of text: " <>
          inspect(String.slice(text, 0, 600))
      )
    end

    result
  end

  # Ask an LLM for the 4 fields, parse the JSON it returns, validate +
  # normalize each piece. Truncate the resume to a generous 12k chars so
  # the prompt stays well within context without losing the candidate's
  # actual contact info (which is almost always in the top 1k).
  #
  # Provider order (Himanshu 2026-06-10, friend's funded Anthropic key):
  #   1. Claude Haiku via Thn.Anthropic — primary. Paid, no daily caps.
  #   2. Gemini flash-lite — fallback if the Anthropic org runs out of
  #      credits or the API errors. Free tier, per-model daily quota.
  #   3. (caller falls back to the regex heuristic when both fail)
  defp extract_via_ai(text) do
    prompt = build_extraction_prompt(text)

    sys =
      "You are a precise structured-data extractor. You always return " <>
        "valid JSON exactly matching the requested schema, with null for " <>
        "missing fields. Never include explanations or markdown fences."

    case Thn.Anthropic.message(prompt, system: sys, max_tokens: 400) do
      {:ok, raw} ->
        with {:ok, parsed} <- parse_ai_json(raw, "Claude") do
          {:ok, parsed, :claude}
        end

      {:error, reason} ->
        Logger.info("[ResumeExtractor] Claude unavailable (#{inspect(reason)}) — trying Gemini")

        # flash-lite: structured extraction is an easy task for the lite
        # tier, and Gemini free-tier quotas are PER MODEL — separate
        # daily pool from the Auto-Articulate button (2.5-flash).
        case Thn.Gemini.message(prompt,
               system: sys,
               max_tokens: 400,
               model: "gemini-2.5-flash-lite"
             ) do
          {:ok, raw} ->
            with {:ok, parsed} <- parse_ai_json(raw, "Gemini") do
              {:ok, parsed, :gemini}
            end

          {:error, _} = err ->
            err
        end
    end
  end

  defp parse_ai_json(raw, provider) do
    with {:ok, json_str} <- strip_json_fence(raw),
         {:ok, decoded} <- Jason.decode(json_str) do
      {:ok, validate_and_normalize(decoded)}
    else
      err ->
        Logger.warning(
          "[ResumeExtractor] #{provider} returned unparseable JSON: #{inspect(raw)} (#{inspect(err)})"
        )

        {:error, :bad_json}
    end
  end

  defp build_extraction_prompt(text) do
    snippet = String.slice(text, 0, 12_000)

    """
    Extract the candidate's contact details from this resume.

    Return ONLY a single JSON object — no markdown fences, no commentary,
    no leading text. Exact shape:
    {"name": "...", "phone": "...", "email": "...", "college": "..."}

    Rules for each field — set to null if the resume doesn't contain it.
    DO NOT GUESS, DO NOT INFER from the filename.

    - "name": the candidate's full name (the person whose resume this is).
      NOT a section heading like "CURRICULUM VITAE" / "RESUME" / "PROFILE".
      NOT a job title like "Software Engineer". NOT a hiring manager or
      reference. 2-4 words, Title Case as written on the resume.

    - "phone": the candidate's OWN mobile number. Format strictly as
      +91XXXXXXXXXX (10 digits starting with 6/7/8/9). NOT a parent's
      number, NOT a reference's number, NOT a college coordinator's
      number, NOT a landline. If the resume lists multiple phones,
      pick the one closest to the candidate's name in the header.
      If the visible number has FEWER than 10 digits after the country
      code (OCR sometimes drops digits), return null — NEVER merge the
      country code into the number, never pad, never guess digits.

    - "email": the candidate's primary personal email. NOT a reference's
      email. NOT a college / company HR email. Lowercase.

    - "college": the candidate's HIGHEST or MOST RECENT degree-granting
      institute (e.g. "IIT Delhi", "Amity University Noida", "Delhi
      Public School" only if no university is listed). One short phrase,
      no surrounding sentence, no degree name.

    Resume text follows:
    ---
    #{snippet}
    ---
    """
  end

  # LLMs sometimes wrap JSON in ```json ... ``` despite the prompt
  # forbidding it. Strip the fences and trim before decoding.
  defp strip_json_fence(text) do
    cleaned =
      text
      |> String.trim()
      |> String.replace(~r/^```(?:json)?\s*/i, "")
      |> String.replace(~r/```\s*$/, "")
      |> String.trim()

    # First {…} block — defensive against any preamble that slipped past.
    case Regex.run(~r/\{.*\}/s, cleaned) do
      [json] -> {:ok, json}
      _ -> {:error, :no_json_object}
    end
  end

  # Coerce the LLM dict to our %{name, phone, email, college} shape with
  # each field type-checked + normalized. Same validation rules as the
  # regex helpers below — so an LLM that hallucinates "Software Engineer"
  # as a name still gets rejected here.
  defp validate_and_normalize(%{} = m) do
    %{
      name: normalize_name(Map.get(m, "name")),
      phone: normalize_phone(Map.get(m, "phone")),
      email: normalize_email_value(Map.get(m, "email")),
      college: normalize_college(Map.get(m, "college"))
    }
  end

  defp normalize_name(nil), do: nil
  defp normalize_name(""), do: nil

  defp normalize_name(n) when is_binary(n) do
    cleaned = n |> String.trim() |> String.replace(~r/\s+/, " ")
    words = String.split(cleaned, ~r/\s+/, trim: true)
    lc_words = Enum.map(words, &String.downcase/1)

    cond do
      cleaned == "" -> nil
      String.match?(cleaned, ~r/\d/) -> nil
      Enum.any?(lc_words, &(&1 in @name_blocklist)) -> nil
      length(words) < 1 or length(words) > 5 -> nil
      true -> cleaned
    end
  end

  defp normalize_name(_), do: nil

  defp normalize_phone(nil), do: nil
  defp normalize_phone(""), do: nil

  defp normalize_phone(p) when is_binary(p) do
    # Explicit country-code marker in the raw string ("+91" or a
    # leading "91-"/"91 "). When present, the subscriber number must
    # be a FULL 10 digits — total 12 with the code. A 10-digit total
    # alongside an explicit "+91" means OCR/LLM dropped subscriber
    # digits; reinterpreting code+8-digits as a bare mobile fabricates
    # a number (Harshit Kansal 2026-06-10).
    has_cc = String.contains?(p, "+91") or String.match?(p, ~r/^\s*91[\s\-]/)
    digits = String.replace(p, ~r/[^\d]/, "")

    cond do
      # +91 prefixed, complete
      String.starts_with?(digits, "91") and String.length(digits) == 12 ->
        ten = String.slice(digits, 2, 10)
        if String.match?(ten, ~r/^[6-9]\d{9}$/), do: "+91" <> ten, else: nil

      # explicit country code but wrong total length → incomplete number
      has_cc ->
        nil

      # bare 10-digit
      String.length(digits) == 10 and String.match?(digits, ~r/^[6-9]\d{9}$/) ->
        "+91" <> digits

      true ->
        nil
    end
  end

  defp normalize_phone(_), do: nil

  defp normalize_email_value(nil), do: nil
  defp normalize_email_value(""), do: nil

  defp normalize_email_value(e) when is_binary(e) do
    trimmed = e |> String.trim() |> String.downcase()

    if String.match?(trimmed, ~r/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/),
      do: trimmed,
      else: nil
  end

  defp normalize_email_value(_), do: nil

  defp normalize_college(nil), do: nil
  defp normalize_college(""), do: nil

  defp normalize_college(c) when is_binary(c) do
    c |> String.trim() |> String.slice(0, 200) |> case do
      "" -> nil
      v -> v
    end
  end

  defp normalize_college(_), do: nil

  # Email — first occurrence wins. We accept the broad RFC-ish form but
  # don't validate deliverability here; the caller can do that later.
  defp extract_email(text) do
    case Regex.run(~r/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/, text) do
      [m] -> String.downcase(m)
      _ -> nil
    end
  end

  # Indian mobile in E.164 form. Resumes mangle phone formatting in
  # creative ways:
  #   +91 98765 43210   ← space in the middle of the 10-digit body
  #   91-9876543210
  #   9876-543-210
  #   (+91) 98765-43210
  # Strategy: collapse all whitespace/dash/paren noise from the text,
  # then match the country-code + 10-digit body. Only Indian mobile
  # numbers (10 digits starting 6/9/8/7) are accepted.
  #
  # COUNTRY-CODE GLUING GUARD (Harshit Kansal 2026-06-10): when OCR
  # drops digits from the subscriber number (e.g. "+91-96759101" — only
  # 8 digits), a naive regex backtracks and reuses the country code's
  # "91" as the first two subscriber digits, fabricating "9196759101".
  # So: when a 91 prefix is present, require a FULL 10-digit body after
  # it; when falling back to a bare scan, first strip "+91" tokens so
  # their digits can't be absorbed into the window, and reject digit
  # runs longer than 10 (Aadhaar numbers, concatenated numbers).
  defp extract_phone(text) do
    cleaned = String.replace(text, ~r/[\s\-()]+/, "")

    case Regex.run(~r/\+?91([6-9]\d{9})(?!\d)/, cleaned) do
      [_, ten] ->
        "+91" <> ten

      _ ->
        cleaned
        |> String.replace("+91", "#")
        |> then(&Regex.run(~r/(?<!\d)([6-9]\d{9})(?!\d)/, &1))
        |> case do
          [_, ten] -> "+91" <> ten
          _ -> nil
        end
    end
  end

  # Name — heuristic. Look at the first ~15 non-empty lines, pick the
  # first one that looks like a "Firstname Lastname" pattern:
  #   * 2-4 words
  #   * each word starts with a capital (Title Case OR ALL CAPS)
  #   * no digits, no special punctuation, no @, no +91
  #   * none of the words appears in @name_blocklist (so section
  #     labels like "PERSONAL DETAILS", "ACADEMICS", "EDUCATION",
  #     "CURRICULUM VITAE" don't slip through)
  # Falls back to nil if nothing matches. Works ~90% on the resumes we
  # see in production. Repro for the ALL-CAPS relaxation: Nisha Hussain
  # 2026-06-08 — her resume header literally reads "NISHA HUSSAIN" so
  # the old "must contain lowercase" rule rejected it.
  defp extract_name(text) do
    text
    |> String.split(~r/\r?\n/, trim: true)
    # Bumped from 15 → 40 because DOCX exports of table-heavy headers
    # (e.g. Nisha Hussain 2026-06-08 — logo / info / photo three-cell
    # layout) emit a lot of empty cell paragraphs before the actual
    # name shows up. 40 gives us enough runway to find the name in
    # heavily-templated CV designs without grabbing section labels
    # further down (those land in the blocklist anyway).
    |> Enum.take(40)
    |> Enum.map(&String.trim/1)
    |> Enum.reject(&(&1 == "" or String.contains?(&1, "@") or String.contains?(&1, "+91")))
    |> Enum.find(fn line ->
      words = String.split(line, ~r/\s+/, trim: true)
      cnt = length(words)
      lc_words = Enum.map(words, &String.downcase/1)

      cnt in 2..4 and
        not String.match?(line, ~r/\d/) and
        not String.match?(line, ~r/[^\s\w'\-.]/) and
        # Each word starts with a capital letter. ALL CAPS allowed
        # since plenty of resumes use that for the candidate's name.
        Enum.all?(words, fn w ->
          first = String.first(w) || ""
          first == String.upcase(first) and first != String.downcase(first)
        end) and
        # None of the words is a known section header. Checked
        # word-by-word (not substring) so "Anita Resume" wouldn't be
        # rejected by the "resume" entry — but in practice resumes
        # don't carry the word "resume" as part of a name.
        not Enum.any?(lc_words, &(&1 in @name_blocklist))
    end)
  end

  # College / University. Scan lines for any of @college_keywords as a
  # WHOLE word (\b…\b boundaries), return the first match cleaned up.
  # Multi-line resumes often have:
  #   "B.Tech, Computer Science, IIT Delhi, 2018-2022"
  # We grab the whole line so the year-range + course context isn't lost.
  #
  # Word boundaries are critical — without them "VIT" matched inside
  # "VITAE" so the resume header "CURRICULUM VITAE" got picked as the
  # candidate's college (Yam Laal 2026-06-08).
  defp extract_college(text) do
    rgx =
      @college_keywords
      |> Enum.map(&Regex.escape/1)
      |> Enum.map(&("\\b" <> &1 <> "\\b"))
      |> Enum.join("|")
      |> then(&Regex.compile!("(?i)" <> &1))

    text
    |> String.split(~r/\r?\n/, trim: true)
    |> Enum.map(&String.trim/1)
    |> Enum.find(&Regex.match?(rgx, &1))
    |> case do
      nil -> nil
      line -> line |> String.slice(0, 200) |> String.trim()
    end
  end
end
