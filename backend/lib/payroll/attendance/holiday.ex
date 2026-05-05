defmodule Payroll.Attendance.Holiday do
  use Ecto.Schema
  import Ecto.Changeset

  schema "holidays" do
    field :name, :string
    field :date, :date
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(holiday, attrs) do
    holiday
    |> cast(attrs, [:name, :date])
    |> validate_required([:name, :date])
  end
end
