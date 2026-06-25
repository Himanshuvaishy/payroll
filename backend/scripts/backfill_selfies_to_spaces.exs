# Backfill: upload every selfie that currently lives on local disk
# (/opt/payroll/uploads/selfies/**) to DigitalOcean Spaces, then
# rewrite attendance_logs rows so their *_selfie_path columns point
# at the new public Spaces URLs.
#
# Idempotent: rows whose paths already start with https:// (already
# on Spaces) are skipped. Missing files on disk are logged and the
# row is left untouched.
#
# Run on droplet (with SPACES_* env vars set in backend.env):
#   export PATH=/usr/local/elixir/bin:$PATH
#   cd /opt/payroll/backend
#   MIX_ENV=prod mix run scripts/backfill_selfies_to_spaces.exs

import Ecto.Query
alias Payroll.Repo
alias Payroll.Attendance.AttendanceLog

uploads_root = System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
public_prefix = "/uploads/"

spaces_cfg =
  Application.get_env(:payroll, :spaces) ||
    raise "SPACES_BUCKET not configured — set SPACES_* env vars before running"

bucket = Keyword.fetch!(spaces_cfg, :bucket)
public_base = Keyword.fetch!(spaces_cfg, :public_base)

IO.puts("Backfilling selfies → s3://#{bucket} (#{public_base})")

ext_for = fn path ->
  case Path.extname(path) |> String.downcase() do
    ".jpg" -> "image/jpeg"
    ".jpeg" -> "image/jpeg"
    ".png" -> "image/png"
    ".webp" -> "image/webp"
    _ -> "application/octet-stream"
  end
end

upload = fn path_str ->
  cond do
    is_nil(path_str) ->
      :skip

    String.starts_with?(path_str, "http://") or String.starts_with?(path_str, "https://") ->
      :already_remote

    String.starts_with?(path_str, public_prefix) ->
      rel = String.replace_prefix(path_str, public_prefix, "")
      full = Path.join(uploads_root, rel)

      if File.exists?(full) do
        body = File.read!(full)
        ct = ext_for.(full)

        op =
          ExAws.S3.put_object(bucket, rel, body,
            acl: "public-read",
            content_type: ct,
            cache_control: "public, max-age=31536000, immutable"
          )

        case ExAws.request(op) do
          {:ok, _} -> {:uploaded, "#{public_base}/#{rel}"}
          {:error, reason} -> {:error, inspect(reason)}
        end
      else
        {:missing, full}
      end

    true ->
      {:unknown, path_str}
  end
end

logs =
  from(l in AttendanceLog,
    where: not is_nil(l.check_in_selfie_path) or not is_nil(l.check_out_selfie_path),
    select: %{
      id: l.id,
      check_in_selfie_path: l.check_in_selfie_path,
      check_out_selfie_path: l.check_out_selfie_path
    }
  )
  |> Repo.all()

IO.puts("Found #{length(logs)} candidate rows")

{ok, already, missing, errored} =
  Enum.reduce(logs, {0, 0, 0, 0}, fn log, {ok, already, missing, err} ->
    in_result = upload.(log.check_in_selfie_path)
    out_result = upload.(log.check_out_selfie_path)

    updates =
      []
      |> then(fn acc ->
        case in_result do
          {:uploaded, url} -> [{:check_in_selfie_path, url} | acc]
          _ -> acc
        end
      end)
      |> then(fn acc ->
        case out_result do
          {:uploaded, url} -> [{:check_out_selfie_path, url} | acc]
          _ -> acc
        end
      end)

    if updates != [] do
      {1, _} =
        from(l in AttendanceLog, where: l.id == ^log.id)
        |> Repo.update_all(set: updates)
    end

    {add_ok, add_already, add_missing, add_err} =
      Enum.reduce([in_result, out_result], {0, 0, 0, 0}, fn r, {a, b, c, d} ->
        case r do
          {:uploaded, _} -> {a + 1, b, c, d}
          :already_remote -> {a, b + 1, c, d}
          {:missing, full} ->
            IO.puts("  missing #{full} (log id #{log.id})")
            {a, b, c + 1, d}

          {:error, reason} ->
            IO.puts("  ERROR log id #{log.id}: #{reason}")
            {a, b, c, d + 1}

          _ ->
            {a, b, c, d}
        end
      end)

    {ok + add_ok, already + add_already, missing + add_missing, err + add_err}
  end)

IO.puts("")
IO.puts("Done.")
IO.puts("  uploaded: #{ok}")
IO.puts("  already on Spaces: #{already}")
IO.puts("  missing on disk: #{missing}")
IO.puts("  errors: #{errored}")
