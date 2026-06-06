defmodule Thn.Candidates.CandidateProfile do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Catalog.{City, College}
  alias Thn.Candidates.CandidateExperience

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @statuses ~w(open_to_work hired not_looking)

  schema "thn_candidate_profiles" do
    field :headline, :string
    field :bio, :string
    field :dob, :date
    field :gender, :string
    field :resume_url, :string
    field :profile_pic_url, :string
    field :years_experience, :integer, default: 0
    field :expected_salary_min, :integer
    field :expected_salary_max, :integer
    field :available_from, :date
    field :languages, {:array, :string}, default: []
    field :skills, {:array, :string}, default: []
    field :status, :string, default: "open_to_work"
    field :college_other, :string
    field :location_city_other, :string
    belongs_to :user, User
    belongs_to :college, College
    belongs_to :location_city, City
    has_many :experiences, CandidateExperience, on_delete: :delete_all
    timestamps(type: :utc_datetime)
  end

  def changeset(profile, attrs) do
    profile
    |> cast(attrs, [
      :headline,
      :bio,
      :dob,
      :gender,
      :resume_url,
      :profile_pic_url,
      :years_experience,
      :expected_salary_min,
      :expected_salary_max,
      :available_from,
      :languages,
      :skills,
      :status,
      :college_other,
      :location_city_other,
      :user_id,
      :college_id,
      :location_city_id
    ])
    |> validate_required([:user_id])
    |> validate_inclusion(:status, @statuses)
    |> unique_constraint(:user_id)
  end
end
