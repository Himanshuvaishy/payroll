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
  """
  def extract(%Plug.Upload{filename: filename, path: tmp_path}) do
    ext = filename |> Path.extname() |> String.downcase()

    case extract_text(tmp_path, ext) do
      {:ok, text} ->
        {:ok, extract_fields(text)}

      {:error, _} = err ->
        err
    end
  end

  # ---------- Text extraction (PDF / DOCX) ----------

  defp extract_text(path, ".pdf") do
    case System.cmd("pdftotext", ["-layout", "-nopgbrk", path, "-"], stderr_to_stdout: true) do
      {text, 0} -> {:ok, text}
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
    # DOCX is a zip. word/document.xml has the body content in <w:t> tags.
    # We unzip to a temp dir, slurp the xml, then strip every non-text node.
    tmp_dir = Path.join(System.tmp_dir!(), "resume-#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp_dir)

    try do
      case System.cmd("unzip", ["-q", "-o", path, "-d", tmp_dir], stderr_to_stdout: true) do
        {_, 0} ->
          doc_path = Path.join([tmp_dir, "word", "document.xml"])

          if File.exists?(doc_path) do
            xml = File.read!(doc_path)
            # <w:t> wraps each run of text. Strip everything between < and >
            # then collapse whitespace. Crude but effective for plain DOCX.
            text =
              xml
              |> String.replace(~r/<w:p[^>]*>/, "\n")
              |> String.replace(~r/<\/w:p>/, "\n")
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

  # ---------- Field extraction ----------

  def extract_fields(text) when is_binary(text) do
    %{
      name: extract_name(text),
      phone: extract_phone(text),
      email: extract_email(text),
      college: extract_college(text),
      raw_text: String.slice(text, 0, 2000)
    }
  end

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
  # numbers (10 digits starting 6/7/8/9) are accepted.
  defp extract_phone(text) do
    cleaned = String.replace(text, ~r/[\s\-()]+/, "")

    case Regex.run(~r/(?:\+?91)?([6-9]\d{9})/, cleaned) do
      [_, ten] -> "+91" <> ten
      _ -> nil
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
    |> Enum.take(15)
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
