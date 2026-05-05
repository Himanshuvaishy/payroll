defmodule Payroll.HR.Designation do
  use Ecto.Schema
  import Ecto.Changeset

  schema "designations" do
    field :title, :string
    field :level, :integer
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(designation, attrs) do
    designation
    |> cast(attrs, [:title, :level])
    |> validate_required([:title, :level])
  end
end
