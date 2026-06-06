defmodule ThnWeb.CompanyController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Companies
  alias ThnWeb.JSONHelpers

  def show(conn, %{"slug" => slug}) do
    # Public endpoint: hide suspended/deleted/unapproved companies.
    case Companies.get_public_company_by_slug(slug) do
      nil -> conn |> put_status(404) |> json(%{error: "not_found"})
      c -> json(conn, %{data: JSONHelpers.company(c)})
    end
  end
end
