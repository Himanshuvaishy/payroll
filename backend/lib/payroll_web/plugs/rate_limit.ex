defmodule PayrollWeb.Plugs.RateLimit do
  @moduledoc """
  Tiny in-memory per-IP rate limiter used by the read-only public API
  endpoints. Sliding 60-second window, 60 requests per window by default
  (override via plug opts `:max` and `:window_ms`).

  Backed by an ETS table that is auto-created on first request — no need
  to add it to the supervision tree.

  This is intentionally minimal: there's no GC, but each lookup prunes
  the bucket so the bucket size stays bounded by `:max`.
  """

  import Plug.Conn
  require Logger

  @table :tm_rate_limit_buckets

  def init(opts) do
    %{
      max: Keyword.get(opts, :max, 60),
      window_ms: Keyword.get(opts, :window_ms, 60_000)
    }
  end

  def call(conn, %{max: max, window_ms: window_ms}) do
    ensure_table()
    key = client_ip(conn)
    now = System.monotonic_time(:millisecond)

    bucket =
      case :ets.lookup(@table, key) do
        [{^key, ts_list}] -> ts_list
        _ -> []
      end

    pruned = Enum.filter(bucket, fn ts -> now - ts < window_ms end)

    if length(pruned) >= max do
      :ets.insert(@table, {key, pruned})

      Logger.warning(
        "[RateLimit] 429 ip=#{key} path=#{conn.request_path} window=#{window_ms}ms count=#{length(pruned)}"
      )

      conn
      |> put_resp_header("retry-after", "60")
      |> put_resp_content_type("application/json")
      |> send_resp(429, Jason.encode!(%{error: "rate_limit_exceeded", retry_after_seconds: 60}))
      |> halt()
    else
      :ets.insert(@table, {key, [now | pruned]})
      conn
    end
  end

  defp ensure_table do
    case :ets.whereis(@table) do
      :undefined ->
        try do
          :ets.new(@table, [:named_table, :public, :set, read_concurrency: true, write_concurrency: true])
        rescue
          # Another process created it concurrently — ignore.
          ArgumentError -> :ok
        end

      _ ->
        :ok
    end
  end

  defp client_ip(conn) do
    case get_req_header(conn, "x-forwarded-for") do
      [val | _] -> val |> String.split(",") |> List.first() |> String.trim()
      _ -> conn.remote_ip |> :inet.ntoa() |> to_string()
    end
  end
end
