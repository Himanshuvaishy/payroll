defmodule Thn.Companies.EmployerProfile do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Companies.Company

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_employer_profiles" do
    field :title, :string
    field :can_post_jobs, :boolean, default: true
    field :can_view_applicants, :boolean, default: true
    field :is_primary, :boolean, default: false
    belongs_to :user, User
    belongs_to :company, Company
    timestamps(type: :utc_datetime)
  end

  def changeset(ep, attrs) do
    ep
    |> cast(attrs, [:title, :can_post_jobs, :can_view_applicants, :is_primary, :user_id, :company_id])
    |> validate_required([:user_id, :company_id])
    |> unique_constraint([:user_id, :company_id])
  end
end
