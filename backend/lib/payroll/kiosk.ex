defmodule Payroll.Kiosk do
  @moduledoc """
  Kiosk Mode — shared-device attendance marking.

  Use case: 10 kitchen staff arrive at the back door. One shared phone
  sits on a stand. Each employee taps their name, enters a 4-digit PIN,
  takes a selfie, and is marked present. The next employee taps their
  name and does the same. No login/logout between employees.

  This module owns:

    * Kiosk-token CRUD (admin generates one per physical device)
    * Employee PIN set / reset / verify (admin sets, employee enters)
    * The two operational entry points the kiosk app calls —
      `check_in_via_kiosk/3` and `check_out_via_kiosk/3` — which delegate
      to the existing `Payroll.Attendance.check_in/2` /
      `Payroll.Attendance.check_out/2` after auth/PIN checks. This way
      ALL downstream behaviour (late-marker stamp, auto-shift detect,
      auto-checkout cron, snapshot SMS, dashboard) keeps working
      unchanged — kiosk is just a different front door.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Scope
  alias Payroll.Kiosk.{Pin, Token}
  alias Payroll.HR.Employee

  # Brute-force protection: 5 wrong PINs in a row → 5-minute lockout
  # of that employee's PIN across all kiosks. Reset on first success.
  @max_pin_attempts 5
  @lockout_seconds 5 * 60

  # ─────────────────── Kiosk token CRUD (admin) ───────────────────

  def list_tokens(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(t in Token,
      where: t.company_id == ^company_id,
      order_by: [desc: t.inserted_at]
    )
    |> Repo.all()
  end

  def create_token(%Scope{} = scope, attrs) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)
    label = (attrs["label"] || attrs[:label] || "Kiosk") |> to_string() |> String.trim()

    %Token{}
    |> Token.changeset(%{
      company_id: company_id,
      token: generate_token(),
      label: label
    })
    |> Repo.insert()
  end

  def revoke_token(%Scope{} = scope, id) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    case Repo.get_by(Token, id: id, company_id: company_id) do
      nil ->
        {:error, :not_found}

      %Token{} = t ->
        t
        |> Token.changeset(%{active: false})
        |> Repo.update()
    end
  end

  # Look up a token by its opaque value and verify it's still active.
  # Stamps `last_used_at` as a side-effect so the admin UI can show
  # "last seen 2 min ago" per kiosk.
  def authenticate_token(token_value) when is_binary(token_value) do
    case Repo.get_by(Token, token: token_value, active: true) do
      nil ->
        {:error, :invalid_token}

      %Token{} = t ->
        now = DateTime.utc_now() |> DateTime.truncate(:second)

        Repo.update_all(
          from(x in Token, where: x.id == ^t.id),
          set: [last_used_at: now]
        )

        {:ok, t}
    end
  end

  def authenticate_token(_), do: {:error, :invalid_token}

  # ─────────────────── Employee PIN (admin sets) ───────────────────

  def set_pin(%Scope{} = scope, employee_id, plain_pin) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    case Repo.get_by(Employee, id: employee_id, company_id: company_id) do
      nil ->
        {:error, :employee_not_found}

      %Employee{} ->
        existing = Repo.get_by(Pin, employee_id: employee_id)

        (existing || %Pin{})
        |> Pin.changeset(%{
          employee_id: employee_id,
          pin: to_string(plain_pin),
          failed_attempts: 0,
          locked_until: nil
        })
        |> Repo.insert_or_update()
    end
  end

  def remove_pin(%Scope{} = scope, employee_id) do
    unless Scope.admin?(scope), do: raise("admin_only")
    company_id = Scope.company_id(scope)

    case Repo.get_by(Employee, id: employee_id, company_id: company_id) do
      nil ->
        {:error, :employee_not_found}

      %Employee{} ->
        case Repo.get_by(Pin, employee_id: employee_id) do
          nil -> {:ok, :no_pin_set}
          %Pin{} = p -> Repo.delete(p)
        end
    end
  end

  def pin_set?(employee_id) do
    Repo.exists?(from p in Pin, where: p.employee_id == ^employee_id)
  end

  # ─────────────────── PIN verification ───────────────────

  # Returns :ok if the PIN matches, {:error, reason} otherwise. On
  # success resets failed_attempts to 0. On failure increments + may
  # lock the row for @lockout_seconds.
  def verify_pin(employee_id, plain_pin) do
    case Repo.get_by(Pin, employee_id: employee_id) do
      nil ->
        {:error, :no_pin_set}

      %Pin{locked_until: %DateTime{} = lu} = p ->
        if DateTime.compare(DateTime.utc_now(), lu) == :lt do
          {:error, {:locked, lu}}
        else
          # Lockout expired — let them try, but reset attempts so a
          # fresh failure doesn't immediately re-lock.
          p
          |> Ecto.Changeset.change(failed_attempts: 0, locked_until: nil)
          |> Repo.update!()

          do_verify(p, plain_pin)
        end

      %Pin{} = p ->
        do_verify(p, plain_pin)
    end
  end

  defp do_verify(%Pin{} = p, plain_pin) do
    if Pbkdf2.verify_pass(plain_pin, p.hashed_pin) do
      p
      |> Ecto.Changeset.change(failed_attempts: 0, locked_until: nil)
      |> Repo.update!()

      :ok
    else
      attempts = p.failed_attempts + 1

      locked_until =
        if attempts >= @max_pin_attempts do
          DateTime.utc_now()
          |> DateTime.add(@lockout_seconds, :second)
          |> DateTime.truncate(:second)
        else
          nil
        end

      p
      |> Ecto.Changeset.change(failed_attempts: attempts, locked_until: locked_until)
      |> Repo.update!()

      if attempts >= @max_pin_attempts do
        {:error, {:locked, locked_until}}
      else
        {:error, {:wrong_pin, @max_pin_attempts - attempts}}
      end
    end
  end

  # ─────────────────── Kiosk check-in / check-out ───────────────────

  # `kiosk_token` is the authenticated Token (NOT the raw string —
  # caller authenticates first via authenticate_token/1).
  # Returns the same shape as Payroll.Attendance.check_in/2.
  def check_in_via_kiosk(%Token{} = kiosk_token, employee_id, attrs) do
    with {:ok, _} <- guard_employee_in_kiosk_company(kiosk_token, employee_id),
         :ok <- verify_pin(employee_id, attrs["pin"] || attrs[:pin]) do
      attrs_without_pin = Map.drop(stringify(attrs), ["pin"])
      Payroll.Attendance.check_in(employee_id, attrs_without_pin)
    end
  end

  def check_out_via_kiosk(%Token{} = kiosk_token, employee_id, attrs) do
    with {:ok, _} <- guard_employee_in_kiosk_company(kiosk_token, employee_id),
         :ok <- verify_pin(employee_id, attrs["pin"] || attrs[:pin]) do
      # The 8h early-checkout gate IS enforced via the kiosk path too —
      # kitchen staff who try to walk out early get the same reason
      # prompt as the personal app. Set enforce_early_checkout_gate
      # explicitly so the intent is documented at the boundary.
      attrs_without_pin =
        attrs
        |> stringify()
        |> Map.drop(["pin"])
        |> Map.put_new("enforce_early_checkout_gate", true)

      Payroll.Attendance.check_out(employee_id, attrs_without_pin)
    end
  end

  # Ensure the employee_id belongs to the same company as the kiosk
  # token. Prevents Kitchen kiosk being used to mark attendance for an
  # employee at Office (different company) — even if they somehow have
  # the same PIN by coincidence.
  defp guard_employee_in_kiosk_company(%Token{company_id: company_id}, employee_id) do
    case Repo.get_by(Employee, id: employee_id, company_id: company_id) do
      nil -> {:error, :employee_not_in_kiosk_company}
      %Employee{} = e -> {:ok, e}
    end
  end

  # ─────────────────── Roster for the kiosk picker screen ───────

  # Return the list of employees the kiosk should display + whether each
  # one has a PIN set. The mobile picker shows only those with a PIN —
  # employees without a PIN can't use the kiosk and need admin setup
  # first.
  def list_roster(%Token{company_id: company_id}) do
    from(e in Employee,
      where: e.company_id == ^company_id and e.status == "active",
      preload: [:user]
    )
    |> Repo.all()
    |> Enum.map(fn emp ->
      %{
        id: emp.id,
        name: emp.user && emp.user.name,
        employee_code: emp.employee_code,
        shift: emp.shift,
        avatar_url: emp.user && emp.user.avatar_url,
        pin_set: pin_set?(emp.id)
      }
    end)
  end

  # ─────────────────── Helpers ───────────────────

  defp generate_token do
    :crypto.strong_rand_bytes(32) |> Base.encode16(case: :lower)
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end

  defp stringify(_), do: %{}
end
