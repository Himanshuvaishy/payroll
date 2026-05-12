defmodule Payroll.Invitations.Invitation do
  use Ecto.Schema
  import Ecto.Changeset

  @valid_roles ~w(admin hr manager employee)

  schema "invitations" do
    field :token, :string
    field :email, :string
    field :name, :string
    field :phone, :string
    field :role, :string, default: "employee"
    field :employee_code, :string
    field :date_of_joining, :date
    field :expires_at, :utc_datetime
    field :accepted_at, :utc_datetime

    belongs_to :company, Payroll.Accounts.Company
    belongs_to :invited_by, Payroll.Accounts.User, foreign_key: :invited_by_user_id
    belongs_to :department, Payroll.HR.Department
    belongs_to :designation, Payroll.HR.Designation
    belongs_to :accepted_user, Payroll.Accounts.User, foreign_key: :accepted_user_id

    timestamps(type: :utc_datetime)
  end

  def create_changeset(attrs) do
    %__MODULE__{}
    |> cast(attrs, [
      :email,
      :name,
      :phone,
      :role,
      :company_id,
      :invited_by_user_id,
      :employee_code,
      :date_of_joining,
      :department_id,
      :designation_id
    ])
    |> validate_required([:company_id, :role])
    |> validate_format(:email, ~r/^[^\s]+@[^\s]+$/)
    |> validate_length(:phone, min: 6, message: "must be a valid phone number")
    |> validate_inclusion(:role, @valid_roles)
    |> normalize_phone()
    |> normalize_email()
    |> validate_phone_or_email_present()
    |> put_change(:token, generate_token())
    |> put_change(
      :expires_at,
      DateTime.utc_now() |> DateTime.add(7, :day) |> DateTime.truncate(:second)
    )
    |> unique_constraint(:token)
  end

  defp validate_phone_or_email_present(changeset) do
    email = get_field(changeset, :email)
    phone = get_field(changeset, :phone)

    has_email? = is_binary(email) and email != ""
    has_phone? = is_binary(phone) and phone != ""

    cond do
      has_email? or has_phone? ->
        changeset

      true ->
        changeset
        |> add_error(:phone, "either phone or email is required — we send the invite link by SMS or email")
        |> add_error(:email, "either phone or email is required — we send the invite link by SMS or email")
    end
  end

  def accept_changeset(invitation, attrs) do
    invitation
    |> cast(attrs, [:accepted_at, :accepted_user_id])
    |> validate_required([:accepted_at, :accepted_user_id])
  end

  def expired?(%__MODULE__{expires_at: at}) when not is_nil(at) do
    DateTime.compare(at, DateTime.utc_now()) == :lt
  end

  def expired?(_), do: false

  def accepted?(%__MODULE__{accepted_at: at}), do: not is_nil(at)

  defp generate_token do
    :crypto.strong_rand_bytes(32) |> Base.url_encode64(padding: false)
  end

  defp normalize_email(changeset) do
    case get_change(changeset, :email) do
      nil -> changeset
      raw ->
        cleaned = raw |> to_string() |> String.trim() |> String.downcase()
        if cleaned == "", do: put_change(changeset, :email, nil), else: put_change(changeset, :email, cleaned)
    end
  end

  defp normalize_phone(changeset) do
    case get_change(changeset, :phone) do
      nil ->
        changeset

      raw ->
        cleaned =
          raw
          |> to_string()
          |> String.replace(~r/[\s\-()]/, "")
          |> String.trim()

        cleaned =
          cond do
            cleaned == "" -> ""
            String.starts_with?(cleaned, "+") -> cleaned
            Regex.match?(~r/^[6-9]\d{9}$/, cleaned) -> "+91" <> cleaned
            Regex.match?(~r/^91[6-9]\d{9}$/, cleaned) -> "+" <> cleaned
            Regex.match?(~r/^0[6-9]\d{9}$/, cleaned) -> "+91" <> String.slice(cleaned, 1, 10)
            true -> cleaned
          end

        if cleaned == "", do: put_change(changeset, :phone, nil), else: put_change(changeset, :phone, cleaned)
    end
  end
end
