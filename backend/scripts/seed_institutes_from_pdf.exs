# Seed the culinary/hotel-management college directory into thn_institutes
# from the PDF Himanshu provided (Culinary_Colleges_India_Combined).
#
# The PDF is a messy multi-sheet export: wrapped cells ("Bhubanesw"/"ar"),
# phones + emails mixed in one column, repeated headers. Rather than a
# brittle column parser, we hand the raw `pdftotext -layout` text to
# Claude Haiku (the funded key already wired as Thn.Anthropic) in batches
# and ask for clean JSON, then upsert each via the fuzzy de-duper so
# re-runs / a later clean CSV merge instead of duplicating.
#
# Run on droplet (PDF must be at /tmp/colleges.pdf, ANTHROPIC_API_KEY set):
#   /opt/payroll/backend/_build/prod/rel/payroll/bin/payroll rpc \
#     'Code.eval_file("/opt/payroll/backend/scripts/seed_institutes_from_pdf.exs")'

require Logger

pdf = "/tmp/colleges.pdf"

{raw, 0} = System.cmd("pdftotext", ["-layout", pdf, "-"])

lines = String.split(raw, "\n")

# Group into per-college blocks. A new block begins at a line that starts
# with a row number ("  12   Banarsidas..."). Continuation lines (wrapped
# name / city / contact) attach to the current block. Drop the repeated
# "Institute Name City State Contact Number" header lines + page noise.
header? = fn l ->
  s = String.downcase(l)
  String.contains?(s, "institute name") or
    (String.contains?(s, "whats app") and String.contains?(s, "viewed")) or
    String.trim(l) in ["Email", "Call", "Whats App", "Acknowledged"]
end

{blocks, cur} =
  Enum.reduce(lines, {[], nil}, fn line, {acc, cur} ->
    cond do
      header?.(line) ->
        {acc, cur}

      Regex.match?(~r/^\s*\d+\s+\S/, line) ->
        # flush previous block, start new
        acc = if cur, do: [cur | acc], else: acc
        {acc, line}

      String.trim(line) == "" ->
        {acc, cur}

      true ->
        # continuation of current block
        {acc, if(cur, do: cur <> "\n" <> line, else: cur)}
    end
  end)

blocks = Enum.reverse(if cur, do: [cur | blocks], else: blocks)
IO.puts("Parsed #{length(blocks)} raw college blocks from PDF")

batches = Enum.chunk_every(blocks, 30)

system = """
You parse raw text extracted from a PDF directory of culinary / hotel-
management colleges in India. Return ONLY a strict JSON array, no prose,
no markdown fences.
"""

prompt_for = fn chunk_text ->
  """
  Below are college entries from a PDF (each starts with a row number).
  Cells are often wrapped across lines and the contact column mixes phone
  numbers and email addresses. Convert to a JSON array; one object per
  college:

  {"name": "...", "city": "..." or null, "state": "..." or null,
   "phones": ["..."], "emails": ["..."]}

  Rules:
  - Join words split across lines: "Bhubanesw"+"ar" => "Bhubaneswar",
    "Uttar"+"Pradesh" => "Uttar Pradesh", "Yamunanag"+"ar" => "Yamunanagar".
  - Put every phone-like value in "phones", every email in "emails".
    Strip leading labels like "Phone:", "WhatsApp:", "Amit:".
  - Expand obvious state abbreviations (UP => "Uttar Pradesh").
  - Drop the leading row number. Use null for a missing city/state.
  - ASCII only: transliterate accents (é=>e). Keep "&" and "-" as-is.
  - Skip rows that have no real institute name.

  Entries:
  #{chunk_text}
  """
end

# Strip any non-ASCII byte that would trip Postgrex (accented Latin), but
# keep plain ASCII. Em-dashes from the PDF are normalised to "-".
sanitize = fn
  nil -> nil
  s when is_binary(s) ->
    s
    |> String.replace(["–", "—"], "-")
    |> String.replace(~r/[^\x00-\x7F]/u, "")
    |> String.trim()
    |> case do
      "" -> nil
      v -> v
    end
end

parse_batch = fn chunk_text ->
  case Thn.Anthropic.message(prompt_for.(chunk_text), system: system, max_tokens: 4000) do
    {:ok, raw} ->
      cleaned =
        raw
        |> String.replace(~r/```json\s*/i, "")
        |> String.replace(~r/```/, "")
        |> String.trim()

      case Jason.decode(cleaned) do
        {:ok, list} when is_list(list) -> list
        other ->
          Logger.error("[seed] JSON parse failed: #{inspect(other)} :: #{String.slice(cleaned, 0, 200)}")
          []
      end

    {:error, reason} ->
      Logger.error("[seed] Anthropic failed: #{inspect(reason)}")
      []
  end
end

tally =
  batches
  |> Enum.with_index(1)
  |> Enum.reduce(%{inserted: 0, merged: 0, skipped: 0}, fn {batch, idx}, acc ->
    IO.puts("Batch #{idx}/#{length(batches)} (#{length(batch)} entries)…")
    items = parse_batch.(Enum.join(batch, "\n\n"))

    Enum.reduce(items, acc, fn item, acc ->
      name = sanitize.(item["name"])

      if is_nil(name) do
        %{acc | skipped: acc.skipped + 1}
      else
        attrs = %{
          "name" => name,
          "city" => sanitize.(item["city"]),
          "state" => sanitize.(item["state"]),
          "phones" => (item["phones"] || []) |> Enum.map(sanitize) |> Enum.reject(&is_nil/1),
          "emails" => (item["emails"] || []) |> Enum.map(sanitize) |> Enum.reject(&is_nil/1)
        }

        case Thn.Institutes.upsert_smart(attrs, nil) do
          {:ok, _inst, :inserted} -> %{acc | inserted: acc.inserted + 1}
          {:ok, _inst, :merged} -> %{acc | merged: acc.merged + 1}
          {:error, cs} ->
            Logger.error("[seed] upsert failed for #{name}: #{inspect(cs.errors)}")
            %{acc | skipped: acc.skipped + 1}
        end
      end
    end)
  end)

total = Thn.Institutes.list() |> length()
IO.puts("")
IO.puts("Done. inserted=#{tally.inserted} merged=#{tally.merged} skipped=#{tally.skipped}")
IO.puts("thn_institutes now holds #{total} rows.")
