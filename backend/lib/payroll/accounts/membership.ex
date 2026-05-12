defmodule Payroll.Accounts.Membership do
  use Ecto.Schema
  import Ecto.Changeset

  @roles ~w(owner admin hr manager employee)

  schema "memberships" do
    field :role, :string, default: "employee"
    field :active, :boolean, default: true
    field :revoked_at, :utc_datetime

    belongs_to :company, Payroll.Accounts.Company
    belongs_to :user, Payroll.Accounts.User

    timestamps(type: :utc_datetime)
  end

  def changeset(membership, attrs) do
    membership
    |> cast(attrs, [:role, :company_id, :user_id, :active, :revoked_at])
    |> validate_required([:role, :company_id, :user_id])
    |> validate_inclusion(:role, @roles)
    |> unique_constraint([:company_id, :user_id])
  end

  def roles, do: @roles
end
