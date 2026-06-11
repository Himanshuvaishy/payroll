defmodule Payroll.Accounts.User do
  use Ecto.Schema
  import Ecto.Changeset

  schema "users" do
    field :email, :string
    field :hashed_password, :string, redact: true
    field :password, :string, virtual: true, redact: true
    field :name, :string
    field :phone, :string
    field :avatar_path, :string
    field :confirmed_at, :utc_datetime
    field :notification_dismissed_at, :map, default: %{}
    # Marks this user as a "kiosk device" — a phone left at the
    # kitchen / office entrance. On login, the web app routes them
    # straight to the full-screen Team Check-In grid instead of the
    # owner dashboard. The team check-in endpoints accept them even
    # though they aren't admin/owner. See migration
    # 20260601200000_add_kiosk_mode_to_users.
    field :kiosk_mode, :boolean, default: false

    has_many :memberships, Payroll.Accounts.Membership

    timestamps(type: :utc_datetime)
  end

  def registration_changeset(user, attrs) do
    user
    |> cast(attrs, [:email, :password, :name, :phone])
    |> validate_required([:name])
    |> normalize_email()
    |> normalize_phone()
    |> validate_email_or_phone()
    |> validate_email_format()
    |> validate_password_when_present()
    |> unique_constraint(:email)
    |> hash_password()
  end

  defp validate_email_or_phone(changeset) do
    email = get_field(changeset, :email)
    phone = get_field(changeset, :phone)

    if (is_binary(email) and email != "") or (is_binary(phone) and phone != "") do
      changeset
    else
      add_error(changeset, :email, "either email or phone is required")
    end
  end

  defp validate_email_format(changeset) do
    case get_field(changeset, :email) do
      nil -> changeset
      "" -> changeset
      _ ->
        changeset
        |> validate_format(:email, ~r/^[^\s]+@[^\s]+$/, message: "must have @")
        |> validate_length(:email, max: 160)
    end
  end

  defp validate_password_when_present(changeset) do
    email = get_field(changeset, :email)
    phone = get_field(changeset, :phone)
    pw = get_change(changeset, :password)

    has_email? = is_binary(email) and email != ""
    has_phone? = is_binary(phone) and phone != ""

    cond do
      # Email-only signup → password is required (no other way to sign in)
      has_email? and not has_phone? and is_nil(pw) ->
        add_error(changeset, :password, "is required when signing up with email only")

      is_binary(pw) ->
        validate_length(changeset, :password, min: 8, max: 72)

      true ->
        changeset
    end
  end

  def changeset(user, attrs) do
    user
    |> cast(attrs, [:email, :name, :phone, :confirmed_at])
    |> validate_required([:email, :name])
    |> unique_constraint(:email)
  end

  @doc """
  Admin-panel MANUAL employee creation — for staff who own neither a
  phone nor an email (kitchen team marking attendance on the shared
  kiosk). Only name is required; the row is a "display-only" account
  that cannot log in anywhere until an admin later fills in a phone
  or email. Phone/email still normalize + validate when present, so
  the same form works for employees who DO have one. Himanshu
  2026-06-11.
  """
  def admin_create_changeset(user, attrs) do
    user
    |> cast(attrs, [:email, :password, :name, :phone])
    |> validate_required([:name])
    |> normalize_email()
    |> normalize_phone()
    |> validate_email_format()
    |> validate_password_when_present()
    |> unique_constraint(:email)
    |> hash_password()
  end

  @doc """
  Permissive changeset used by admins when editing an employee's linked
  User from the admin panel. Unlike `changeset/2` this does NOT require
  email — so admins can fill in contact details for "display-only" users
  (employees that were created without email/phone) without being blocked
  by validation. It still normalises both fields, validates email format
  when present, and enforces the unique-email constraint.
  """
  def admin_edit_changeset(user, attrs) do
    user
    |> cast(attrs, [:name, :email, :phone, :avatar_path])
    |> normalize_email()
    |> normalize_phone()
    |> validate_email_format()
    |> unique_constraint(:email)
  end

  @doc """
  Self-service profile update — name, phone, email. No password handling here
  (that's `password_reset_changeset/2`). Mirrors registration validation so
  email-or-phone is always present and emails stay unique.
  """
  def profile_changeset(user, attrs) do
    user
    |> cast(attrs, [:name, :phone, :email, :avatar_path])
    |> validate_required([:name])
    |> normalize_email()
    |> normalize_phone()
    |> validate_email_or_phone()
    |> validate_email_format()
    |> unique_constraint(:email)
  end

  @doc """
  Used by the forgot-password flow. Validates and hashes a new password,
  leaving everything else alone.
  """
  def password_reset_changeset(user, attrs) do
    user
    |> cast(attrs, [:password])
    |> validate_required([:password])
    |> validate_length(:password, min: 8, max: 72)
    |> hash_password()
  end

  def valid_password?(%__MODULE__{hashed_password: hashed}, password)
      when is_binary(hashed) and byte_size(password) > 0 do
    Pbkdf2.verify_pass(password, hashed)
  end

  def valid_password?(_, _) do
    Pbkdf2.no_user_verify()
    false
  end

  defp hash_password(changeset) do
    case get_change(changeset, :password) do
      nil ->
        changeset

      pw ->
        changeset
        |> put_change(:hashed_password, Pbkdf2.hash_pwd_salt(pw))
        |> delete_change(:password)
    end
  end

  defp normalize_email(changeset) do
    case get_change(changeset, :email) do
      nil -> changeset
      e -> put_change(changeset, :email, e |> String.trim() |> String.downcase())
    end
  end

  defp normalize_phone(changeset) do
    case get_change(changeset, :phone) do
      nil ->
        changeset

      p ->
        cleaned = p |> to_string() |> String.replace(~r/[\s\-()]/, "") |> String.trim()
        if cleaned == "", do: put_change(changeset, :phone, nil), else: put_change(changeset, :phone, cleaned)
    end
  end
end
