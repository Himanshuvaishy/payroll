defmodule Thn.Companies.CompanyMember do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Companies.Company

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @roles ~w(owner admin viewer)
  def roles, do: @roles

  schema "thn_company_members" do
    field :membership_role, :string, default: "admin"
    belongs_to :company, Company
    belongs_to :user, User
    timestamps(type: :utc_datetime)
  end

  def changeset(m, attrs) do
    m
    |> cast(attrs, [:membership_role, :company_id, :user_id])
    |> validate_required([:membership_role, :company_id, :user_id])
    |> validate_inclusion(:membership_role, @roles)
    |> unique_constraint([:company_id, :user_id])
  end
end
