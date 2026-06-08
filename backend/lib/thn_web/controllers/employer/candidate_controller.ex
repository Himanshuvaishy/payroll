defmodule ThnWeb.Employer.CandidateController do
  @moduledoc """
  Employer-side edit + delete on candidate User rows. The applicant
  detail page uses these endpoints to give HR full CRUD on a
  candidate without bouncing them through the admin console.

  Editable fields are intentionally narrow:
    - name, phone, email
  Everything else (roles, active flag, last_login, etc.) stays
  admin-only — HR shouldn't be able to silently de-role someone
  through this surface.
  """
  use Phoenix.Controller, formats: [:json]

  alias Thn.Accounts.User
  alias Thn.Companies
  alias Payroll.Repo

  def update(conn, %{"id" => id} = params) do
    with %{} = _company <- current_company(conn) || :no_company,
         %User{} = user <- Repo.get(User, id),
         true <- "candidate" in (user.roles || []),
         attrs <- whitelist_attrs(params),
         {:ok, updated} <- patch_user(user, attrs) do
      json(conn, %{data: %{id: updated.id, name: updated.name, phone: updated.phone, email: updated.email}})
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      false ->
        conn |> put_status(403) |> json(%{error: "not_a_candidate"})

      {:error, %Ecto.Changeset{} = cs} ->
        conn
        |> put_status(422)
        |> json(%{errors: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)})
    end
  end

  def delete(conn, %{"id" => id}) do
    # Soft-delete: flip User.active=false. Cascading hard-delete is
    # too dangerous — the User row is the parent of CandidateProfile,
    # Applications, and (post-onboard) the Payroll.Employee bridge.
    # Marking inactive hides them from every employer-facing list and
    # blocks future logins without nuking historical pipeline data.
    with %{} = _company <- current_company(conn) || :no_company,
         %User{} = user <- Repo.get(User, id),
         true <- "candidate" in (user.roles || []),
         {:ok, _} <- user |> User.changeset(%{active: false}) |> Repo.update() do
      json(conn, %{data: %{id: user.id, deleted: true}})
    else
      :no_company ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      false ->
        conn |> put_status(403) |> json(%{error: "not_a_candidate"})

      {:error, %Ecto.Changeset{} = cs} ->
        conn
        |> put_status(422)
        |> json(%{errors: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)})
    end
  end

  defp whitelist_attrs(params) do
    Map.take(params, ["name", "phone", "email"])
  end

  defp patch_user(user, attrs) do
    # User.changeset requires :roles + :active_role which we don't
    # want to touch here — pass the existing values explicitly so the
    # required-fields check passes without changing them. (Wouldn't be
    # an issue if we had a focused changeset; cheap to do it inline.)
    attrs =
      attrs
      |> Map.put("roles", user.roles)
      |> Map.put("active_role", user.active_role)

    user |> User.changeset(attrs) |> Repo.update()
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)

    case Companies.get_employer_profile_for_user(user.id) do
      nil -> nil
      ep -> ep.company
    end
  end
end
