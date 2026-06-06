defmodule Thn.Accounts do
  @moduledoc "User account context — phone-based identity, role membership."
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.Accounts.User

  @doc """
  Normalize a phone for storage and bypass-list comparison.

  Folds common Indian-entry shapes to E.164 (+91XXXXXXXXXX):
  - "9876543210"     -> "+919876543210"
  - "09876543210"    -> "+919876543210"   (leading 0 dropped)
  - "919876543210"   -> "+919876543210"
  - "0919876543210"  -> "+919876543210"   (leading 0 dropped from country code)
  - "+919876543210"  -> "+919876543210"   (E.164 passthrough)

  Anything explicitly starting with "+" is kept verbatim (international
  signups), but non-digit junk is always stripped first. The previous
  implementation could fold an 11-digit input starting with 0 to a wrong
  country code (e.g. "+852XXXXXXXX" → Hong Kong instead of "+91XXXXXXXXXX"
  India). The current rules below avoid that.
  """
  def normalize_phone(phone) when is_binary(phone) do
    raw = String.trim(phone)
    digits = String.replace(raw, ~r/[^\d]/, "")
    len = byte_size(digits)

    cond do
      # Empty / way too short — refuse rather than coerce to "+".
      len < 8 -> nil

      # E.164 cap is 15 digits (ITU-T E.164). Refuse anything longer to
      # stop a user planting a non-routable bogus phone in the DB.
      len > 15 -> nil

      String.starts_with?(raw, "+") and len >= 8 ->
        "+" <> digits

      len == 10 ->
        "+91" <> digits

      len == 11 and String.starts_with?(digits, "0") ->
        "+91" <> String.slice(digits, 1..-1//1)

      len == 12 and String.starts_with?(digits, "91") ->
        "+" <> digits

      len == 13 and String.starts_with?(digits, "091") ->
        "+" <> String.slice(digits, 1..-1//1)

      true ->
        "+" <> digits
    end
  end

  def normalize_phone(_other), do: nil

  def get_user(id) when is_binary(id), do: Repo.get(User, id)
  def get_user!(id), do: Repo.get!(User, id)

  def find_user_by_phone(phone) do
    Repo.get_by(User, phone: normalize_phone(phone))
  end

  def list_users(opts \\ []) do
    User
    |> maybe_filter_role(opts[:role])
    |> order_by(desc: :inserted_at)
    |> Repo.all()
  end

  defp maybe_filter_role(q, nil), do: q
  defp maybe_filter_role(q, role), do: where(q, [u], ^to_string(role) in u.roles)

  def create_user(attrs) do
    attrs = normalize_role_attrs(attrs)

    %User{}
    |> User.changeset(attrs)
    |> Repo.insert()
  end

  def update_user(%User{} = user, attrs) do
    user
    |> User.changeset(attrs)
    |> Repo.update()
  end

  def upsert_user_for_phone(phone, attrs \\ %{}) do
    phone = normalize_phone(phone)

    case find_user_by_phone(phone) do
      nil -> create_user(Map.merge(%{"phone" => phone}, atomize(attrs)))
      user -> {:ok, user}
    end
  end

  @doc """
  Ensure `role` is in user.roles and set it as active_role.
  Used by verify_otp when an existing user signs in choosing a role they
  haven't used before (e.g. signed up as candidate, now coming as employer).
  """
  def ensure_role_and_activate(%User{} = user, role) when is_binary(role) do
    if role in User.valid_roles() do
      new_roles = if role in user.roles, do: user.roles, else: user.roles ++ [role]
      update_user(user, %{roles: new_roles, active_role: role})
    else
      {:error, :invalid_role}
    end
  end

  def switch_active_role(%User{} = user, role) when is_binary(role) do
    cond do
      role not in User.valid_roles() -> {:error, :invalid_role}
      role not in user.roles -> {:error, :role_not_granted}
      true -> update_user(user, %{active_role: role})
    end
  end

  defp normalize_role_attrs(attrs) do
    a = atomize(attrs)
    cond do
      Map.has_key?(a, "roles") and Map.has_key?(a, "active_role") ->
        a

      Map.has_key?(a, "role") ->
        role = a["role"] || "candidate"
        a
        |> Map.put_new("roles", [role])
        |> Map.put_new("active_role", role)
        |> Map.delete("role")

      true ->
        a
    end
  end

  def mark_login(%User{} = user) do
    user
    |> Ecto.Changeset.change(last_login_at: DateTime.utc_now() |> DateTime.truncate(:second))
    |> Repo.update()
  end

  defp atomize(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
