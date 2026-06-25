# Clean re-seed of thn_institutes from /tmp/institutes.json — the
# authoritative XLSX (Culinary_Colleges_India_Combined) extracted via
# openpyxl (name/city/state/phones/emails, emails split out of the
# contact column, state abbreviations expanded, ASCII-normalised).
#
# Supersedes the earlier PDF seed: TRUNCATE then re-insert via the fuzzy
# de-duper so near-duplicate names merge into one row. thn_institutes
# has no inbound FKs (standalone directory), so the truncate is safe.
#
# Run on droplet:
#   /opt/payroll/backend/_build/prod/rel/payroll/bin/payroll rpc \
#     'Code.eval_file("/opt/payroll/backend/scripts/seed_institutes_from_json.exs")'

require Logger

items = "/tmp/institutes.json" |> File.read!() |> Jason.decode!()
IO.puts("Loaded #{length(items)} items from JSON")

Payroll.Repo.query!("TRUNCATE thn_institutes")
IO.puts("Truncated thn_institutes")

tally =
  Enum.reduce(items, %{inserted: 0, merged: 0, skipped: 0}, fn item, acc ->
    attrs = %{
      "name" => item["name"],
      "city" => item["city"],
      "state" => item["state"],
      "phones" => item["phones"] || [],
      "emails" => item["emails"] || []
    }

    case Thn.Institutes.upsert_smart(attrs, nil) do
      {:ok, _inst, :inserted} -> %{acc | inserted: acc.inserted + 1}
      {:ok, _inst, :merged} -> %{acc | merged: acc.merged + 1}
      {:error, cs} ->
        Logger.error("[seed] #{item["name"]}: #{inspect(cs.errors)}")
        %{acc | skipped: acc.skipped + 1}
    end
  end)

total = Thn.Institutes.list() |> length()
IO.puts("Done. inserted=#{tally.inserted} merged=#{tally.merged} skipped=#{tally.skipped}")
IO.puts("thn_institutes now holds #{total} rows.")
