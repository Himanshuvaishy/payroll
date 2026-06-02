defmodule PayrollWeb.AdminDeviceController do
  @moduledoc """
  Admin-side management of "kiosk device" users — phones the owner
  leaves at entrances so every employee can mark attendance on a
  shared device.

  Each device is a regular Payroll.Accounts.User with `kiosk_mode = true`.
  Login flow is identical to any other user (OTP via phone). The
  difference is purely UX-side: kiosk-mode users land on a full-screen
  /kiosk-mode page instead of the owner dashboard, and they can call
  /admin/attendance/check-in to mark attendance for any employee in
  the same company.

  Routes (admin pipeline, /api/v1/admin/devices):

      GET    /                      ← list kiosk-mode users in my company
      POST   /                      ← create new device { name, phone }
      PUT    /:user_id/kiosk-mode   ← toggle existing user { enabled: bool }
      DELETE /:user_id              ← revoke (sets kiosk_mode = false)
  """

  use PayrollWeb, :controller
  import Ecto.Query, only: [from: 2]

  alias Payroll.{Accounts, Repo, Scope}
  alias Payroll.Accounts.{User, Membership}

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      company_id = Scope.company_id(scope)

      devices =
        from(u in User,
          join: m in Membership,
          on: m.user_id == u.id,
          where: m.company_id == ^company_id and u.kiosk_mode == true,
          order_by: [asc: u.name],
          select: u
        )
        |> Repo.all()

      json(conn, %{data: Enum.map(devices, &render_device/1)})
    end
  end

  @doc """
  Create a brand-new kiosk-device user. `name` is the human label
  ("Kitchen entrance"); `phone` is the SIM the device uses to receive
  OTPs for login. The user becomes a member of the admin's company
  with role = employee (no admin powers beyond the team-checkin
  endpoint which keys on kiosk_mode, not role).
  """
  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      name = (params["name"] || "") |> to_string() |> String.trim()
      phone_raw = (params["phone"] || "") |> to_string() |> String.trim()
      phone = e164_in(phone_raw)

      cond do
        name == "" ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "name is required"})

        phone == "" ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: "phone is required (device's SIM number)"})

        true ->
          # If a user with this phone already exists, just toggle
          # their kiosk_mode flag on. Otherwise create.
          case Accounts.get_user_by_phone(phone) do
            %User{} = existing ->
              case enable_kiosk(existing, scope) do
                {:ok, u} ->
                  conn |> put_status(:ok) |> json(%{data: render_device(u), existing: true})

                {:error, reason} ->
                  conn
                  |> put_status(:unprocessable_entity)
                  |> json(%{error: to_string(reason)})
              end

            nil ->
              create_fresh_device(conn, scope, name, phone)
          end
      end
    end
  end

  @doc """
  Update an existing kiosk device. Accepts any combination of:
    - `name`     — rename the device (e.g. "Kitchen entrance phone" →
                   "Counter phone")
    - `enabled`  — toggle kiosk_mode on/off (promote a regular user
                   into a device, or revoke device status)
    - `phone`    — rare but supported, e.g. when the SIM is swapped.
                   Goes through the same E.164 normalization as
                   create/2 so a 10-digit "8882796950" becomes
                   "+918882796950".

  Only fields present in params are touched — passing `enabled` alone
  doesn't blank `name`.
  """
  def update(%{assigns: %{scope: scope}} = conn, %{"user_id" => user_id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      company_id = Scope.company_id(scope)

      case Repo.get(User, user_id) do
        nil ->
          conn |> put_status(:not_found) |> json(%{error: "user_not_found"})

        %User{} = u ->
          if user_in_company?(u.id, company_id) do
            changes =
              %{}
              |> maybe_put_name(params)
              |> maybe_put_phone(params)
              |> maybe_put_enabled(params)

            if changes == %{} do
              # Nothing to update — return the current row so the
              # client doesn't 422 when an edit form is submitted
              # without changes.
              json(conn, %{data: render_device(u)})
            else
              u
              |> Ecto.Changeset.change(changes)
              |> Repo.update()
              |> case do
                {:ok, updated} -> json(conn, %{data: render_device(updated)})
                {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
              end
            end
          else
            conn |> put_status(:forbidden) |> json(%{error: "user_not_in_your_company"})
          end
      end
    end
  end

  defp maybe_put_name(map, %{"name" => name}) when is_binary(name) do
    trimmed = String.trim(name)
    if trimmed == "", do: map, else: Map.put(map, :name, trimmed)
  end

  defp maybe_put_name(map, _), do: map

  defp maybe_put_phone(map, %{"phone" => phone}) when is_binary(phone) do
    trimmed = String.trim(phone)
    if trimmed == "", do: map, else: Map.put(map, :phone, e164_in(trimmed))
  end

  defp maybe_put_phone(map, _), do: map

  defp maybe_put_enabled(map, %{"enabled" => enabled}) do
    Map.put(map, :kiosk_mode, enabled == true or enabled == "true")
  end

  defp maybe_put_enabled(map, _), do: map

  @doc "Revoke device status (alias for update with enabled=false)."
  def delete(%{assigns: %{scope: scope}} = conn, %{"user_id" => user_id}) do
    update(conn, %{"user_id" => user_id, "enabled" => false})
    |> tap(fn _ -> _ = scope end)
  end

  # ─────────────────── private helpers ───────────────────

  defp enable_kiosk(%User{} = u, %Scope{} = scope) do
    company_id = Scope.company_id(scope)

    if user_in_company?(u.id, company_id) do
      u |> Ecto.Changeset.change(kiosk_mode: true) |> Repo.update()
    else
      # Existing user, but in different company. Add membership +
      # flip kiosk_mode. (Multi-org pattern — same as
      # Invitations.accept/2 attaching a 2nd membership.)
      Repo.transaction(fn ->
        case Accounts.add_membership(company_id, u.id, "employee") do
          {:ok, _} ->
            case u |> Ecto.Changeset.change(kiosk_mode: true) |> Repo.update() do
              {:ok, updated} -> updated
              {:error, cs} -> Repo.rollback(cs)
            end

          {:error, cs} ->
            Repo.rollback(cs)
        end
      end)
    end
  end

  defp create_fresh_device(conn, scope, name, phone) do
    company_id = Scope.company_id(scope)

    Repo.transaction(fn ->
      with {:ok, user} <-
             Accounts.register_user(%{
               "name" => name,
               "phone" => phone
             }),
           {:ok, updated} <-
             user |> Ecto.Changeset.change(kiosk_mode: true) |> Repo.update(),
           {:ok, _m} <-
             Accounts.add_membership(company_id, updated.id, "employee") do
        updated
      else
        {:error, reason} -> Repo.rollback(reason)
      end
    end)
    |> case do
      {:ok, user} ->
        conn |> put_status(:created) |> json(%{data: render_device(user), existing: false})

      {:error, %Ecto.Changeset{} = cs} ->
        conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})

      {:error, other} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: inspect(other)})
    end
  end

  defp user_in_company?(user_id, company_id) do
    Repo.exists?(
      from(m in Membership,
        where: m.user_id == ^user_id and m.company_id == ^company_id
      )
    )
  end

  defp render_device(%User{} = u) do
    %{
      id: u.id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      kiosk_mode: u.kiosk_mode,
      created_at: u.inserted_at
    }
  end

  defp errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end

  # Normalize Indian phone numbers to E.164 (`+91XXXXXXXXXX`) so the
  # OTP login flow finds the user. Without this, a 10-digit "8882796950"
  # gets stored as-is on the user row, but the OTP system verifies
  # "+918882796950" → no match → user lands on the signup screen
  # instead of the kiosk grid. Repro on 2026-06-02: kitchen operations
  # phone created without +91 prefix.
  #
  # Behaviour:
  #   "8882796950"      → "+918882796950"   (10-digit Indian mobile)
  #   "918882796950"    → "+918882796950"   (11+digit, assume India CC)
  #   "+918882796950"   → "+918882796950"   (already E.164)
  #   "+15551234567"    → "+15551234567"    (other countries — pass-through)
  #   ""                → ""                (let the controller reject)
  defp e164_in(raw) do
    cleaned = raw |> String.replace(~r/[\s\-()]/, "")

    cond do
      cleaned == "" -> ""
      String.starts_with?(cleaned, "+") -> cleaned
      Regex.match?(~r/^[6-9]\d{9}$/, cleaned) -> "+91" <> cleaned
      Regex.match?(~r/^91[6-9]\d{9}$/, cleaned) -> "+" <> cleaned
      true -> cleaned
    end
  end
end
