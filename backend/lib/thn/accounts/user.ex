defmodule Thn.Accounts.User do
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @roles ~w(candidate employer admin)

  def valid_roles, do: @roles

  schema "thn_users" do
    field :phone, :string
    field :email, :string
    field :name, :string
    field :roles, {:array, :string}, default: []
    field :active_role, :string
    field :active, :boolean, default: true
    field :last_login_at, :utc_datetime
    has_one :candidate_profile, Thn.Candidates.CandidateProfile
    timestamps(type: :utc_datetime)
  end

  def changeset(user, attrs) do
    user
    |> cast(attrs, [:phone, :email, :name, :roles, :active_role, :active, :last_login_at])
    |> validate_required([:phone, :roles, :active_role])
    |> validate_subset(:roles, @roles)
    |> validate_inclusion(:active_role, @roles)
    |> validate_active_role_in_roles()
    |> validate_format(:phone, ~r/^\+\d{10,15}$/)
    |> unique_constraint(:phone)
    |> unique_constraint(:email)
  end

  defp validate_active_role_in_roles(changeset) do
    roles = get_field(changeset, :roles) || []
    active = get_field(changeset, :active_role)

    if active && active not in roles do
      add_error(changeset, :active_role, "must be one of the user's roles")
    else
      changeset
    end
  end
end
