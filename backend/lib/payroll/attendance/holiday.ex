defmodule Payroll.Attendance.Holiday do
  use Ecto.Schema
  import Ecto.Changeset

  schema "holidays" do
    field :name, :string
    field :date, :date

    belongs_to :company, Payroll.Accounts.Company

    timestamps(type: :utc_datetime)
  end

  def changeset(h, attrs) do
    h
    |> cast(attrs, [:company_id, :name, :date])
    |> validate_required([:company_id, :name, :date])
  end
end
