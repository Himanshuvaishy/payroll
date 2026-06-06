defmodule Thn.SentryScrubber do
  @moduledoc """
  `Sentry.before_send` callback that drops PII from events before they leave
  this server. Wired via `config :sentry, before_send: {Thn.SentryScrubber, :scrub}`.

  What we strip:
    * Authorization / Cookie headers
    * Request body / params fields that look like personal identifiers
      (phone, email, name, password, code, token, secret)
    * The full :request data when there's no other way to scrub deep keys

  Returning `nil` from a `before_send` callback drops the event entirely.
  We never do that here — we just sanitise.
  """

  @sensitive_keys ~w(phone email name password code token secret authorization cookie set-cookie)
  @sensitive_pattern Enum.map(@sensitive_keys, &Regex.escape/1) |> Enum.join("|")

  def scrub(%Sentry.Event{} = event) do
    %{event |
      request: scrub_request(event.request),
      extra:   scrub_map(event.extra || %{}),
      user:    scrub_user(event.user)
    }
  end

  # ── Internals ───────────────────────────────────────────────────────

  defp scrub_request(nil), do: nil
  defp scrub_request(%{} = req) do
    req
    |> Map.update(:headers, %{}, &scrub_headers/1)
    |> Map.update(:data, nil, &scrub_data/1)
    |> Map.update(:cookies, nil, fn _ -> "[Filtered]" end)
  end

  defp scrub_headers(headers) when is_map(headers) do
    Enum.into(headers, %{}, fn {k, v} ->
      if sensitive?(k), do: {k, "[Filtered]"}, else: {k, v}
    end)
  end
  defp scrub_headers(other), do: other

  defp scrub_data(nil), do: nil
  defp scrub_data(s) when is_binary(s), do: s
  defp scrub_data(map) when is_map(map), do: scrub_map(map)
  defp scrub_data(list) when is_list(list), do: Enum.map(list, &scrub_data/1)
  defp scrub_data(other), do: other

  defp scrub_map(map) when is_map(map) do
    Enum.into(map, %{}, fn {k, v} ->
      cond do
        sensitive?(k) -> {k, "[Filtered]"}
        is_map(v) -> {k, scrub_map(v)}
        is_list(v) -> {k, Enum.map(v, fn x -> if is_map(x), do: scrub_map(x), else: x end)}
        true -> {k, v}
      end
    end)
  end

  defp scrub_user(nil), do: nil
  defp scrub_user(%{} = u) do
    u
    |> Map.update(:email, nil, fn _ -> "[Filtered]" end)
    |> Map.update(:username, nil, fn _ -> "[Filtered]" end)
    |> Map.update(:ip_address, nil, fn _ -> "[Filtered]" end)
  end

  defp sensitive?(k) when is_atom(k), do: sensitive?(Atom.to_string(k))
  defp sensitive?(k) when is_binary(k) do
    Regex.match?(~r/(#{@sensitive_pattern})/i, k)
  end
  defp sensitive?(_), do: false
end
