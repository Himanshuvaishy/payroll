defmodule Thn.Applications.ApplicationAnswer do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Applications.Application
  alias Thn.Jobs.ScreeningQuestion

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_application_answers" do
    field :answer, :string
    belongs_to :application, Application
    belongs_to :screening_question, ScreeningQuestion
    timestamps(type: :utc_datetime)
  end

  def changeset(a, attrs) do
    a
    |> cast(attrs, [:answer, :application_id, :screening_question_id])
    |> validate_required([:answer, :application_id, :screening_question_id])
  end
end
