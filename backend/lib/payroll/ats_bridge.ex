defmodule Payroll.AtsBridge do
  @moduledoc """
  The ONLY module that crosses the payroll ↔ THN namespace boundary.

  Two responsibilities right now (Phase 3):
    * `ensure_thn_user_for/1` — given a payroll user, return the matching
      Thn.Accounts.User row. If no link exists yet, find-or-create the
      THN user (by phone match) and insert a `thn_payroll_links` row.
    * `mint_jwt/1` — given a Thn.Accounts.User, return a Guardian JWT
      suitable for /api/ats/* routes.

  Phase 4 will add `onboard/2` — the Hire→Onboard handoff that creates
  a payroll Employee + Users row from a THN application + candidate
  profile when admin clicks "Mark as Joined".

  Strict boundary rule: payroll code NEVER imports Thn.* directly except
  through this module. Thn code NEVER touches payroll tables.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Accounts.User, as: PayrollUser
  alias Payroll.AtsBridge.Link
  alias Thn.Accounts.User, as: ThnUser

  @doc """
  Returns `{:ok, %ThnUser{}}` for the given payroll user.

  Order of resolution:
    1. Existing link → load and return the linked thn_user.
    2. No link, but a thn_users row exists with matching phone → link
       them and return.
    3. No link, no matching thn_user → create a fresh thn_users row
       seeded from the payroll user (phone is the canonical identity
       key) and link them.

  The thn_users row is always created with `roles = ["employer"]`
  initially — payroll's admin/owner/HR all map to employer-side
  access in the ATS by default. Phase 5 will wire role mapping more
  precisely.
  """
  def ensure_thn_user_for(%PayrollUser{id: pid} = payroll_user) do
    case Repo.get_by(Link, payroll_user_id: pid) do
      %Link{thn_user_id: tid} ->
        case Repo.get(ThnUser, tid) do
          %ThnUser{} = u -> {:ok, u}
          nil -> {:error, :stale_link}
        end

      nil ->
        case find_or_create_thn_user(payroll_user) do
          {:ok, thn_user} ->
            now = DateTime.utc_now() |> DateTime.truncate(:second)

            link_attrs = %{
              payroll_user_id: pid,
              thn_user_id: thn_user.id,
              linked_at: now
            }

            %Link{}
            |> Link.changeset(link_attrs)
            |> Repo.insert()
            |> case do
              {:ok, _link} -> {:ok, thn_user}
              {:error, _} = err -> err
            end

          {:error, _} = err ->
            err
        end
    end
  end

  defp find_or_create_thn_user(%PayrollUser{phone: phone} = payroll_user)
       when is_binary(phone) and phone != "" do
    case Repo.get_by(ThnUser, phone: phone) do
      %ThnUser{} = u -> {:ok, u}
      nil -> create_thn_user(payroll_user)
    end
  end

  defp find_or_create_thn_user(%PayrollUser{} = payroll_user) do
    # No phone on file — still create a thn_users row but without phone.
    # Real flow: payroll users always have phones, so this branch is
    # mostly defensive.
    create_thn_user(payroll_user)
  end

  defp create_thn_user(%PayrollUser{} = payroll_user) do
    attrs = %{
      phone: payroll_user.phone || "unknown-#{payroll_user.id}",
      email: payroll_user.email,
      name: payroll_user.name,
      roles: ["employer"],
      active_role: "employer",
      active: true
    }

    %ThnUser{}
    |> ThnUser.changeset(attrs)
    |> Repo.insert()
  end

  @doc """
  Mint a Guardian JWT for the given THN user. The JWT goes back to the
  frontend, which stores it as `ats_token` in localStorage and sends it
  as `Authorization: Bearer …` on every /api/ats/* call.
  """
  def mint_jwt(%ThnUser{} = thn_user) do
    case Thn.Guardian.encode_and_sign(thn_user, %{}, ttl: {30, :days}) do
      {:ok, token, _claims} -> {:ok, token}
      {:error, _} = err -> err
    end
  end
end
