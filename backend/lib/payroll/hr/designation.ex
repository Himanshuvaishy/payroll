defmodule Payroll.HR.Designation do
  use Ecto.Schema
  import Ecto.Changeset

  schema "designations" do
    field :title, :string
    field :level, :integer

    belongs_to :company, Payroll.Accounts.Company
    has_many :employees, Payroll.HR.Employee

    timestamps(type: :utc_datetime)
  end

  def changeset(designation, attrs) do
    designation
    |> cast(attrs, [:title, :level, :company_id])
    |> validate_required([:title, :company_id])
  end
end
