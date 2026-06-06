defmodule ThnWeb.Admin.AuditController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.AdminAudit
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    list = AdminAudit.list(
      admin_user_id: params["admin_user_id"],
      target_type: params["target_type"],
      target_id: params["target_id"],
      action: params["action"],
      from: parse(params["from"]),
      to: parse(params["to"]),
      limit: parse_int(params["limit"])
    )
    json(conn, %{data: Enum.map(list, &JSONHelpers.admin_action/1)})
  end

  defp parse(nil), do: nil
  defp parse(""), do: nil
  defp parse(s) when is_binary(s) do
    case DateTime.from_iso8601(s) do
      {:ok, dt, _} -> dt
      _ ->
        case Date.from_iso8601(s) do
          {:ok, d} -> DateTime.new!(d, ~T[00:00:00], "Etc/UTC")
          _ -> nil
        end
    end
  end

  defp parse_int(nil), do: nil
  defp parse_int(n) when is_integer(n), do: n

  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      :error -> nil
    end
  end
end
