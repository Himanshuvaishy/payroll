defmodule Payroll.Accounts do
  @moduledoc """
  Authentication, companies, users, and memberships.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.Accounts.{Company, Membership, User}

  # ----- Companies -----

  def list_companies, do: Repo.all(Company)
  def get_company!(id), do: Repo.get!(Company, id)

  def get_company_by_slug(slug) when is_binary(slug) do
    Repo.get_by(Company, slug: slug)
  end

  def create_company(attrs) do
    case %Company{} |> Company.changeset(attrs) |> Repo.insert() do
      {:ok, company} = ok ->
        seed_default_leave_types(company.id)
        Payroll.Reimbursements.seed_default_types(company.id)
        ok

      err ->
        err
    end
  end

  @doc """
  Seed Indian-standard default leave types for a new company.
  Idempotent: does nothing if any leave types already exist.
  """
  def seed_default_leave_types(company_id) do
    alias Payroll.Attendance.LeaveType

    existing =
      from(t in LeaveType, where: t.company_id == ^company_id, limit: 1)
      |> Repo.one()

    if is_nil(existing) do
      # Three types exposed to employees:
      #   * SL  — Sick Leave (planned, can be future-dated)
      #   * OTH — Other (catch-all, can be future-dated)
      #   * EML — Emergency Leave (today only, gated by check-in,
      #          triggers urgent admin notification)
      # Quotas left blank — apply-anytime policy. Loss-of-Pay isn't a
      # leave type anymore; it's a per-leave flag (`lop_days` on the
      # request) that the admin sets at approval time when the leave
      # should be unpaid.
      defaults = [
        %{code: "SL", name: "Sick Leave", annual_quota: nil, monthly_quota: nil},
        %{code: "OTH", name: "Other", annual_quota: nil, monthly_quota: nil},
        %{code: "EML", name: "Emergency Leave", annual_quota: nil, monthly_quota: nil}
      ]

      Enum.each(defaults, fn d ->
        %LeaveType{}
        |> LeaveType.changeset(Map.put(d, :company_id, company_id))
        |> Repo.insert()
      end)
    end

    :ok
  end

  # ----- Users -----

  def get_user!(id), do: Repo.get!(User, id)
  def get_user_by_email(email) when is_binary(email), do: Repo.get_by(User, email: email)

  def get_user_by_phone(phone) when is_binary(phone) do
    normalized = normalize_phone(phone)

    if normalized == "" do
      nil
    else
      from(u in User, where: u.phone == ^normalized, limit: 1)
      |> Repo.one()
    end
  end

  def register_user(attrs) do
    %User{}
    |> User.registration_changeset(attrs)
    |> Repo.insert()
  end

  @doc """
  Admin-panel manual employee creation. Unlike register_user/1 this
  allows users with NEITHER phone NOR email — display-only accounts
  for kitchen staff who mark attendance on the shared kiosk and can't
  receive an invite link. Himanshu 2026-06-11.
  """
  def register_user_by_admin(attrs) do
    %User{}
    |> User.admin_create_changeset(attrs)
    |> Repo.insert()
  end

  def authenticate_user(email, password) do
    user = get_user_by_email(email)

    cond do
      user && User.valid_password?(user, password) -> {:ok, user}
      user -> {:error, :bad_credentials}
      true -> {:error, :bad_credentials}
    end
  end

  @doc """
  Authenticate by email OR phone.
  """
  def authenticate_by_identifier(identifier, password) when is_binary(identifier) do
    user =
      if String.contains?(identifier, "@") do
        get_user_by_email(String.downcase(String.trim(identifier)))
      else
        get_user_by_phone(identifier)
      end

    cond do
      user && User.valid_password?(user, password) -> {:ok, user}
      user -> {:error, :bad_credentials}
      true ->
        Pbkdf2.no_user_verify()
        {:error, :bad_credentials}
    end
  end

  defp normalize_phone(phone) do
    phone
    |> to_string()
    |> String.replace(~r/[\s\-()]/, "")
    |> String.trim()
  end

  # ----- Memberships -----

  def add_membership(company_id, user_id, role \\ "employee") do
    %Membership{}
    |> Membership.changeset(%{company_id: company_id, user_id: user_id, role: role})
    |> Repo.insert()
  end

  @doc """
  Lists ACTIVE memberships only (used to scope login + picker).
  """
  def list_user_memberships(user_id) do
    from(m in Membership,
      where: m.user_id == ^user_id and m.active == true,
      preload: [:company]
    )
    |> Repo.all()
  end

  def list_user_memberships_including_revoked(user_id) do
    from(m in Membership, where: m.user_id == ^user_id, preload: [:company])
    |> Repo.all()
  end

  @doc """
  Is this user still allowed to use the app?

  Returns true when the user has at least one ACTIVE membership where
  the corresponding employee row (if it exists) has status="active".
  Owners typically have no employee row — we allow them through on
  membership.active alone.

  Returns false when:
    - All memberships are revoked, OR
    - Every membership's employee row is inactive/resigned/terminated.

  Used by:
    * AuthController.login + otp_request — refuse to issue a token
    * Plugs.Authenticate — invalidate live sessions every request
  Added 2026-06-04 per Himanshu: "ex-employee must not be able to log
  in via mobile or email, and existing sessions should auto sign-out".
  """
  def user_active?(%User{id: user_id}), do: user_active?(user_id)

  def user_active?(user_id) when is_integer(user_id) do
    q =
      from m in Membership,
        left_join: e in Payroll.HR.Employee,
          on: e.user_id == m.user_id and e.company_id == m.company_id,
        where:
          m.user_id == ^user_id and m.active == true and
            (is_nil(e.id) or e.status == "active"),
        select: count(m.id)

    (Repo.one(q) || 0) > 0
  end

  def user_active?(_), do: false

  def get_membership(company_id, user_id) do
    Repo.get_by(Membership, company_id: company_id, user_id: user_id)
  end

  def get_active_membership(company_id, user_id) do
    Repo.get_by(Membership, company_id: company_id, user_id: user_id, active: true)
  end

  def revoke_membership(%Membership{} = m) do
    m
    |> Membership.changeset(%{
      active: false,
      revoked_at: DateTime.utc_now() |> DateTime.truncate(:second)
    })
    |> Repo.update()
  end

  def reactivate_membership(%Membership{} = m) do
    m
    |> Membership.changeset(%{active: true, revoked_at: nil})
    |> Repo.update()
  end

  # ----- Tokens -----

  @token_salt "payroll-user-auth"
  # Auth tokens never expire on the clock — the kitchen kiosk phones,
  # owner laptops and staff mobiles must stay signed in until somebody
  # explicitly taps "Sign out" or an admin revokes the user. The
  # session ends in three other ways and ONLY those three:
  #   1. user hits the "Sign out" button (token cleared client-side)
  #   2. admin marks the user's employee row status != "active" or
  #      flips the membership active=false → the auth plug's
  #      Accounts.user_active?/1 check rejects the next request
  #   3. PHX_SECRET_KEY_BASE is rotated on the server → ALL tokens
  #      become invalid (a deliberate kill-switch we keep for breach
  #      response)
  # Switched from 14d → :infinity 2026-06-05 per Himanshu after kiosk
  # phones at the Salad House started getting auto-signed-out every
  # fortnight, defeating the "tap & go" UX the kitchen relies on.
  @token_max_age :infinity

  @reset_salt "payroll-password-reset"
  @reset_max_age_seconds 60 * 60

  def generate_user_token(%User{id: id}) do
    Phoenix.Token.sign(PayrollWeb.Endpoint, @token_salt, id)
  end

  def verify_user_token(token) when is_binary(token) do
    case Phoenix.Token.verify(PayrollWeb.Endpoint, @token_salt, token,
           max_age: @token_max_age
         ) do
      {:ok, user_id} -> {:ok, get_user!(user_id)}
      {:error, reason} -> {:error, reason}
    end
  end

  def verify_user_token(_), do: {:error, :missing}

  # ----- Password reset -----

  @doc """
  Generates a one-hour password-reset token. The token bakes in a fingerprint
  of the current hashed password so changing the password invalidates any
  outstanding reset links automatically.
  """
  def generate_password_reset_token(%User{id: id, hashed_password: hp}) do
    fingerprint =
      :crypto.hash(:sha256, hp || "")
      |> Base.url_encode64(padding: false)
      |> binary_part(0, 12)

    Phoenix.Token.sign(PayrollWeb.Endpoint, @reset_salt, {id, fingerprint})
  end

  @doc """
  Verifies a password-reset token. Returns `{:ok, user}` if the token is
  valid and the user's hashed_password fingerprint still matches.
  """
  def verify_password_reset_token(token) when is_binary(token) do
    case Phoenix.Token.verify(PayrollWeb.Endpoint, @reset_salt, token,
           max_age: @reset_max_age_seconds
         ) do
      {:ok, {user_id, fingerprint}} ->
        user = get_user!(user_id)

        current_fp =
          :crypto.hash(:sha256, user.hashed_password || "")
          |> Base.url_encode64(padding: false)
          |> binary_part(0, 12)

        if Plug.Crypto.secure_compare(current_fp, fingerprint),
          do: {:ok, user},
          else: {:error, :invalidated}

      {:error, reason} ->
        {:error, reason}
    end
  end

  def verify_password_reset_token(_), do: {:error, :missing}

  @doc """
  Updates a user's password. Hashes via Pbkdf2 and clears any virtual
  password field. Returns `{:ok, user}` or `{:error, changeset}`.
  """
  def update_password(%User{} = user, password) when is_binary(password) do
    user
    |> User.password_reset_changeset(%{"password" => password})
    |> Repo.update()
  end

  @doc """
  Update a user's own profile fields (name, phone, email, avatar_path).
  Validates via the registration changeset (which enforces email-or-phone +
  format + uniqueness). Returns `{:ok, user}` or `{:error, changeset}`.

  `avatar_path` is included in the allow-list so the /me/avatar upload
  endpoint can persist the saved file path here. Without it the upload
  silently no-op'd: file landed on disk, response was 200, but the
  user's avatar_path stayed blank — so the picture never showed up in
  the UI.
  """
  def update_profile(%User{} = user, attrs) do
    allowed = Map.take(stringify(attrs), ["name", "phone", "email", "avatar_path"])

    user
    |> User.profile_changeset(allowed)
    |> Repo.update()
  end

  @valid_dismiss_surfaces ~w(reimbursements attendance leaves)

  @doc """
  Stamp the user's `notification_dismissed_at[surface]` to `now`. The
  dashboard approvals summary filters out items whose `inserted_at` is
  before this timestamp so the sidebar badge clears the moment they
  visit the page. A new item arriving later will re-trigger the badge
  because its `inserted_at` is newer than the stamp.

  Uses an atomic Postgres `||` (jsonb merge) so two concurrent calls
  for different surfaces don't lose updates — without this, the second
  request's read-modify-write would overwrite the first's surface key.

  Returns `{:ok, user}` or `{:error, :invalid_surface}`.
  """
  def mark_notifications_seen(%User{id: user_id} = _user, surface)
      when surface in @valid_dismiss_surfaces do
    now = DateTime.utc_now() |> DateTime.truncate(:second) |> DateTime.to_iso8601()

    case Repo.query(
           """
           UPDATE users
              SET notification_dismissed_at = COALESCE(notification_dismissed_at, '{}'::jsonb)
                                              || jsonb_build_object($1::text, $2::text)
            WHERE id = $3
           RETURNING id
           """,
           [surface, now, user_id]
         ) do
      {:ok, %{num_rows: 1}} ->
        {:ok, Repo.get!(User, user_id)}

      {:ok, _} ->
        {:error, :not_found}

      {:error, _} = err ->
        err
    end
  end

  def mark_notifications_seen(_, _), do: {:error, :invalid_surface}

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
