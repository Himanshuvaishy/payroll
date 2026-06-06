defmodule Thn.Candidates.CandidateExperience do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Candidates.CandidateProfile
  alias Thn.Catalog.Department

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_candidate_experiences" do
    field :company_name, :string
    field :role, :string
    field :start_date, :date
    field :end_date, :date
    field :current, :boolean, default: false
    field :description, :string
    belongs_to :candidate_profile, CandidateProfile
    belongs_to :department, Department
    timestamps(type: :utc_datetime)
  end

  def changeset(exp, attrs) do
    exp
    |> cast(attrs, [
      :company_name,
      :role,
      :start_date,
      :end_date,
      :current,
      :description,
      :candidate_profile_id,
      :department_id
    ])
    |> validate_required([:company_name, :role, :candidate_profile_id])
  end
end
