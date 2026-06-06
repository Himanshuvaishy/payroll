defmodule Thn.Jobs.ScreeningQuestion do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Jobs.Job

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @types ~w(short_text paragraph dropdown yes_no)

  schema "thn_screening_questions" do
    field :question, :string
    field :question_type, :string, default: "short_text"
    field :options, {:array, :string}, default: []
    field :required, :boolean, default: true
    field :position, :integer, default: 0
    belongs_to :job, Job
    timestamps(type: :utc_datetime)
  end

  def changeset(q, attrs) do
    q
    |> cast(attrs, [:question, :question_type, :options, :required, :position, :job_id])
    |> validate_required([:question, :job_id])
    |> validate_inclusion(:question_type, @types)
    |> validate_length(:question, min: 3, max: 500)
  end
end
