defmodule Payroll.HR.Department do
  use Ecto.Schema
  import Ecto.Changeset

  schema "departments" do
    field :name, :string
    field :code, :string
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(department, attrs) do
    department
    |> cast(attrs, [:name, :code])
    |> validate_required([:name, :code])
  end
end
