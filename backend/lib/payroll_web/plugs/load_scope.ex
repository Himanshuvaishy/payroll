defmodule PayrollWeb.Plugs.LoadScope do
  @moduledoc """
  Resolves the active company for the request. Picks:
    1. The company from the `X-Company-Slug` header (if user has a membership), or
    2. The user's first membership.

  Assigns `:scope` (a `Payroll.Scope` struct). Halts 403 if no membership.
  """

  import Plug.Conn
  alias Payroll.{Accounts, Repo, Scope}

  def init(opts), do: opts

  def call(%Plug.Conn{assigns: %{current_user: user}} = conn, _opts) do
    slug = List.first(get_req_header(conn, "x-company-slug"))
    memberships = Accounts.list_user_memberships(user.id)

    membership =
      case slug && Enum.find(memberships, fn m -> m.company.slug == slug end) do
        nil -> List.first(memberships)
        false -> List.first(memberships)
        found -> found
      end

    case membership do
      nil ->
        conn
        |> put_resp_content_type("application/json")
        |> send_resp(403, Jason.encode!(%{error: "no_company_membership"}))
        |> halt()

      m ->
        # ensure company is loaded
        m = Repo.preload(m, :company)
        assign(conn, :scope, Scope.for(user, m.company, m))
    end
  end

  def call(conn, _opts), do: conn
end
