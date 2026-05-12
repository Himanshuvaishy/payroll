defmodule Payroll.Tax.ITDeclaration do
  use Ecto.Schema
  import Ecto.Changeset

  schema "it_declarations" do
    field :financial_year, :string
    field :regime, :string, default: "new"
    field :status, :string, default: "draft"
    field :total_claimed, :decimal, default: Decimal.new(0)

    belongs_to :employee, Payroll.HR.Employee
    has_many :declaration_items, Payroll.Tax.DeclarationItem

    timestamps(type: :utc_datetime)
  end

  def changeset(d, attrs) do
    d
    |> cast(attrs, [:employee_id, :financial_year, :regime, :status, :total_claimed])
    |> validate_required([:employee_id, :financial_year])
    |> validate_inclusion(:regime, ~w(old new))
    |> validate_inclusion(:status, ~w(draft submitted approved))
  end
end
