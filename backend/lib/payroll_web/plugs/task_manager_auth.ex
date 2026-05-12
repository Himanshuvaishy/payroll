defmodule PayrollWeb.Plugs.TaskManagerAuth do
  @moduledoc """
  Plug that authenticates calls from the Salad House task manager
  (task.amigo.gg) to the read-only public API.

  Expects header `X-API-Key: <token>` matching `TASK_MANAGER_API_KEY`
  in the environment. Compared using a constant-time function to defeat
  timing attacks.

  On success the plug assigns the resolved company (via
  `TASK_MANAGER_COMPANY_SLUG`, defaulting to "the-salad-house") to
  `conn.assigns.tm_company` so downstream controllers don't have to
  hard-code anything.
  """

  import Plug.Conn
  require Logger

  alias Payroll.Repo
  alias Payroll.Accounts.Company

  @default_slug "the-salad-house"

  def init(opts), do: opts

  def call(conn, _opts) do
    expected = System.get_env("TASK_MANAGER_API_KEY") || ""
    provided = get_req_header(conn, "x-api-key") |> List.first() || ""

    cond do
      expected == "" ->
        reject(conn, "server_misconfigured: TASK_MANAGER_API_KEY not set")

      not Plug.Crypto.secure_compare(provided, expected) ->
        Logger.warning(
          "[TaskManagerAuth] rejected key from ip=#{client_ip(conn)} path=#{conn.request_path}"
        )

        reject(conn, "invalid_api_key")

      true ->
        slug = System.get_env("TASK_MANAGER_COMPANY_SLUG") || @default_slug

        case Repo.get_by(Company, slug: slug) do
          nil ->
            reject(conn, "company_not_found: #{slug}")

          company ->
            Logger.info(
              "[TaskManagerAuth] ok ip=#{client_ip(conn)} path=#{conn.request_path} company=#{slug}"
            )

            assign(conn, :tm_company, company)
        end
    end
  end

  defp reject(conn, msg) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(401, Jason.encode!(%{error: msg}))
    |> halt()
  end

  defp client_ip(conn) do
    case get_req_header(conn, "x-forwarded-for") do
      [val | _] -> val |> String.split(",") |> List.first() |> String.trim()
      _ -> conn.remote_ip |> :inet.ntoa() |> to_string()
    end
  end
end
