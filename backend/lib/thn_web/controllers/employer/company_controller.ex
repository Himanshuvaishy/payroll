defmodule ThnWeb.Employer.CompanyController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Companies, Uploads}
  alias ThnWeb.JSONHelpers

  def show(conn, _params) do
    user = Guardian.Plug.current_resource(conn)

    case Companies.primary_company_membership(user.id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "no_company"})

      %{company: c, profile: p, membership_role: role} ->
        json(conn, %{
          data: JSONHelpers.employer_profile(p),
          company: JSONHelpers.company(c),
          membership_role: role,
          permissions: Companies.permissions_for(role)
        })
    end
  end

  def update(conn, params) do
    user = Guardian.Plug.current_resource(conn)
    case Companies.get_employer_profile_for_user(user.id) do
      nil ->
        # First-time setup — create the company + profile + member row + default templates
        case Companies.create_employer_with_company(user.id, sanitize(params)) do
          {:ok, %{company: c, profile: p}} ->
            json(conn, %{data: %{company: JSONHelpers.company(c), profile: JSONHelpers.employer_profile(p)}})

          {:error, cs} ->
            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end

      ep ->
        case Companies.update_company(ep.company, sanitize(params)) do
          {:ok, updated} ->
            _ = Companies.ensure_member(updated.id, user.id, "owner")
            _ = Companies.seed_default_wa_templates(updated.id)
            json(conn, %{data: JSONHelpers.company(updated)})

          {:error, cs} ->
            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  def upload_logo(conn, %{"file" => upload}) do
    user = Guardian.Plug.current_resource(conn)
    case Companies.get_employer_profile_for_user(user.id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "no_company"})

      ep ->
        case Uploads.save_company_logo(upload, ep.company.id) do
          {:ok, url} ->
            {:ok, _} = Companies.update_company(ep.company, %{logo_url: url})
            json(conn, %{url: url})

          {:error, reason} ->
            conn |> put_status(400) |> json(%{error: to_string(reason)})
        end
    end
  end

  def upload_logo(conn, _), do: conn |> put_status(400) |> json(%{error: "missing_file"})

  defp sanitize(params) do
    Map.take(params, [
      "name",
      "type",
      "industry",
      "state",
      "description",
      "website",
      "address",
      "size",
      "contact_email",
      "contact_phone",
      "linkedin_url",
      "instagram_url",
      "google_maps_url",
      "city_id",
      "city_text",
      "logo_url",
      "banner_url"
    ])
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
