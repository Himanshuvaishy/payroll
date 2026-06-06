defmodule ThnWeb.Plugs.RateLimit do
  @moduledoc """
  Generic per-bucket rate-limit plug. Wraps `Hammer.check_rate/3` and returns
  429 with a `Retry-After` header when the bucket is full.

  Usage:

      plug ThnWeb.Plugs.RateLimit,
        bucket: "jd_parse",
        scale_ms: 60_000 * 60,     # 1 hour
        limit: 10,
        key: :user

  `:key` selects how the bucket is partitioned:

    * `:user` — by `Guardian.Plug.current_resource(conn).id`. Falls back to IP if
      no user is on the conn (shouldn't happen on authenticated pipelines).
    * `:ip`   — by `conn.remote_ip` (good for public endpoints).
  """
  import Plug.Conn

  def init(opts) do
    Keyword.merge([key: :user, limit: 30, scale_ms: 60_000], opts)
  end

  def call(conn, opts) do
    key = bucket_key(conn, opts)

    case Hammer.check_rate(key, opts[:scale_ms], opts[:limit]) do
      {:allow, _count} ->
        conn

      {:deny, _limit} ->
        retry_after = div(opts[:scale_ms], 1000)

        conn
        |> put_resp_header("retry-after", Integer.to_string(retry_after))
        |> put_status(429)
        |> Phoenix.Controller.json(%{
          error: "rate_limited",
          message: "Too many requests. Try again in #{retry_after}s.",
          retry_after_seconds: retry_after
        })
        |> halt()
    end
  end

  defp bucket_key(conn, opts) do
    name = opts[:bucket] || "default"

    suffix =
      case opts[:key] do
        :user ->
          case Guardian.Plug.current_resource(conn) do
            %{id: id} -> "u:#{id}"
            _ -> "ip:#{ip(conn)}"
          end

        :ip ->
          "ip:#{ip(conn)}"

        other ->
          "key:#{inspect(other)}"
      end

    "#{name}:#{suffix}"
  end

  defp ip(conn) do
    case Plug.Conn.get_req_header(conn, "x-forwarded-for") do
      [val | _] -> val |> String.split(",") |> hd() |> String.trim()
      _ -> conn.remote_ip |> :inet_parse.ntoa() |> to_string()
    end
  end
end
