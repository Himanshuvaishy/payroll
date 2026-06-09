defmodule Thn.Applications.SpreadsheetExtractor do
  @moduledoc """
  Bulk-candidate import from spreadsheets exported from Google Sheets,
  Excel, or LibreOffice. Each ROW = one candidate (unlike PDF/DOCX
  where each FILE = one candidate).

  Designed for the bulk-import page in /ats/employer when HR has a
  Google Sheet of WhatsApp leads — name, phone, email, college laid
  out in columns. We auto-detect which column is which by matching
  the header row against a keyword list, so the sheet doesn't have
  to follow a rigid template:

      | Candidate Name | Mobile        | Email             | College         |
      | Sneha Deka     | 9876543210    | sneha@x.com       | Amity Gurgaon   |
      | Ravi Kumar     | +918812345678 | ravi.k@y.com      | IIT Bombay      |

  XLSX / XLS / ODS get pre-converted to CSV via libreoffice headless
  (already installed for OCR). CSV is parsed inline with a tiny
  state-machine that handles quoted fields + embedded commas.

  Usage:
      {:ok, candidates} = SpreadsheetExtractor.extract(plug_upload)
      # => [%{name: "Sneha", phone: "+91...", email: "...", college: "..."}, ...]
  """

  require Logger

  # Header keywords for each candidate field. Lowercased, normalized
  # (whitespace → spaces, dashes/underscores → spaces). First column
  # whose header matches ANY of the keywords wins; subsequent matches
  # are ignored. Order doesn't matter — we scan the whole header row.
  @column_keywords %{
    name: ~w(name candidate full applicant),
    phone: ~w(phone mobile contact number whatsapp),
    email: ~w(email mail),
    college: ~w(college university institute school education qualification),
    headline: ~w(role designation position experience headline title)
  }

  @doc """
  Parse the uploaded spreadsheet. Returns:
    {:ok, [%{name, phone, email, college, headline, row}, ...]}
    {:error, :unsupported_type}
    {:error, :extraction_failed}
    {:error, :no_rows}

  `row` is the 1-indexed row number in the source sheet (header counts
  as row 1). Surfaced so the UI can say "row 3: missing phone" instead
  of "candidate #2".
  """
  def extract(%Plug.Upload{filename: filename, path: tmp_path}) do
    ext = filename |> Path.extname() |> String.downcase()

    case ensure_csv(tmp_path, ext) do
      {:ok, csv_path, cleanup} ->
        try do
          parse_csv(csv_path)
        after
          cleanup.()
        end

      {:error, _} = err ->
        err
    end
  end

  # ---------- File-type normalization ----------

  defp ensure_csv(path, ".csv"), do: {:ok, path, fn -> :ok end}

  defp ensure_csv(path, ext) when ext in [".xlsx", ".xls", ".ods"] do
    # libreoffice converts spreadsheets to CSV with comma delimiter +
    # UTF-8 + quoted fields. Same headless toolchain we use for OCR.
    out_dir = Path.join(System.tmp_dir!(), "sheet-csv-#{System.unique_integer([:positive])}")
    File.mkdir_p!(out_dir)

    case System.cmd(
           "libreoffice",
           ["--headless", "--convert-to", "csv", "--outdir", out_dir, path],
           stderr_to_stdout: true
         ) do
      {_, 0} ->
        case Path.wildcard(Path.join(out_dir, "*.csv")) do
          [csv | _] ->
            {:ok, csv, fn -> File.rm_rf!(out_dir) end}

          [] ->
            File.rm_rf!(out_dir)
            Logger.warning("[SpreadsheetExtractor] libreoffice produced no CSV for #{path}")
            {:error, :extraction_failed}
        end

      {err, _} ->
        File.rm_rf!(out_dir)
        Logger.warning("[SpreadsheetExtractor] libreoffice convert failed: #{err}")
        {:error, :extraction_failed}
    end
  rescue
    e in ErlangError ->
      Logger.error("[SpreadsheetExtractor] libreoffice not available: #{inspect(e)}")
      {:error, :extraction_failed}
  end

  defp ensure_csv(_, _), do: {:error, :unsupported_type}

  # ---------- CSV parsing ----------

  defp parse_csv(csv_path) do
    with {:ok, raw} <- File.read(csv_path),
         rows when is_list(rows) <- parse_csv_rows(raw),
         [header | data_rows] <- rows do
      column_map = detect_columns(header)

      candidates =
        data_rows
        |> Enum.with_index(2)
        |> Enum.map(fn {cells, row_num} -> build_candidate(cells, column_map, row_num) end)
        |> Enum.reject(&is_nil/1)

      if candidates == [] do
        {:error, :no_rows}
      else
        {:ok, candidates}
      end
    else
      _ -> {:error, :extraction_failed}
    end
  end

  # Tiny RFC-4180-ish CSV parser. Handles:
  #   * Quoted fields ("Name with, comma")
  #   * Escaped quotes inside quoted fields ("He said ""hi""")
  #   * \r\n, \n, or \r line endings
  # Returns a list of cell-lists (one per row), trimming the trailing
  # blank row most exports tack on. Good enough for the candidate-list
  # use case; not trying to handle every Excel-export edge case.
  defp parse_csv_rows(raw) when is_binary(raw) do
    raw
    |> String.replace("\r\n", "\n")
    |> String.replace("\r", "\n")
    |> parse_rows([], [], "", false)
  end

  defp parse_rows(<<>>, rows, current_row, current_cell, _in_quotes) do
    last_row = Enum.reverse([current_cell | current_row])
    final = Enum.reverse([last_row | rows])
    # Drop trailing rows that are entirely empty (one blank cell)
    Enum.reject(final, fn r -> r == [""] or Enum.all?(r, &(&1 == "")) end)
  end

  # Inside quotes: a doubled "" is a literal quote; anything else stays as-is.
  defp parse_rows(<<?", ?", rest::binary>>, rows, current_row, current_cell, true) do
    parse_rows(rest, rows, current_row, current_cell <> "\"", true)
  end

  defp parse_rows(<<?", rest::binary>>, rows, current_row, current_cell, true) do
    parse_rows(rest, rows, current_row, current_cell, false)
  end

  defp parse_rows(<<?", rest::binary>>, rows, current_row, current_cell, false) do
    parse_rows(rest, rows, current_row, current_cell, true)
  end

  defp parse_rows(<<?,, rest::binary>>, rows, current_row, current_cell, false) do
    parse_rows(rest, rows, [current_cell | current_row], "", false)
  end

  defp parse_rows(<<?\n, rest::binary>>, rows, current_row, current_cell, false) do
    completed = Enum.reverse([current_cell | current_row])
    parse_rows(rest, [completed | rows], [], "", false)
  end

  defp parse_rows(<<c::utf8, rest::binary>>, rows, current_row, current_cell, in_quotes) do
    parse_rows(rest, rows, current_row, current_cell <> <<c::utf8>>, in_quotes)
  end

  # ---------- Column detection ----------

  # Returns a map of %{name: 0, phone: 1, email: 2, ...} mapping each
  # field to the column index where it lives. Any field without a
  # match maps to nil (build_candidate skips those fields).
  defp detect_columns(header) do
    header_normalized =
      header
      |> Enum.with_index()
      |> Enum.map(fn {h, i} -> {i, normalize_header(h)} end)

    Enum.into(@column_keywords, %{}, fn {field, keywords} ->
      idx =
        Enum.find_value(header_normalized, fn {i, h} ->
          if Enum.any?(keywords, &String.contains?(h, &1)), do: i, else: nil
        end)

      {field, idx}
    end)
  end

  defp normalize_header(h) when is_binary(h) do
    h
    |> String.downcase()
    |> String.replace(~r/[_\-]/, " ")
    |> String.replace(~r/\s+/, " ")
    |> String.trim()
  end

  defp normalize_header(_), do: ""

  # ---------- Row → candidate map ----------

  defp build_candidate(cells, column_map, row_num) do
    name = pick(cells, column_map[:name]) |> clean()
    phone_raw = pick(cells, column_map[:phone]) |> clean()
    email = pick(cells, column_map[:email]) |> clean() |> downcase()
    college = pick(cells, column_map[:college]) |> clean()
    headline = pick(cells, column_map[:headline]) |> clean()

    phone = normalize_phone(phone_raw)

    # Skip the row entirely if NOTHING was extracted — protects against
    # blank rows + footer rows like "Total:" that don't carry data.
    if name == nil and phone == nil and email == nil do
      nil
    else
      %{
        name: name,
        phone: phone,
        email: email,
        college: college,
        headline: headline,
        row: row_num
      }
    end
  end

  defp pick(_cells, nil), do: nil

  defp pick(cells, idx) when is_integer(idx) do
    Enum.at(cells, idx)
  end

  defp clean(nil), do: nil
  defp clean(""), do: nil

  defp clean(s) when is_binary(s) do
    trimmed = String.trim(s)
    if trimmed == "", do: nil, else: trimmed
  end

  defp downcase(nil), do: nil
  defp downcase(s) when is_binary(s), do: String.downcase(s)

  # Best-effort phone normalization to +91XXXXXXXXXX. Same Indian-mobile
  # rules as the resume extractor: 10-digit body starting 6-9. Accepts
  # numeric strings, +91 prefix, 0 prefix, spaces / dashes / parens.
  defp normalize_phone(nil), do: nil

  defp normalize_phone(s) when is_binary(s) do
    cleaned = String.replace(s, ~r/[\s\-()]+/, "")

    case Regex.run(~r/(?:\+?91|0)?([6-9]\d{9})$/, cleaned) do
      [_, ten] -> "+91" <> ten
      _ -> nil
    end
  end
end
