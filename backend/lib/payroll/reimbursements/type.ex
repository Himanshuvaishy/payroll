defmodule Payroll.Reimbursements.Type do
  use Ecto.Schema
  import Ecto.Changeset

  schema "reimbursement_types" do
    field :name, :string
    field :code, :string
    field :active, :boolean, default: true
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  def changeset(type, attrs) do
    type
    |> cast(attrs, [:name, :code, :active, :company_id])
    |> validate_required([:name, :code, :company_id])
    |> update_change(:code, &normalize_code/1)
    |> validate_length(:name, min: 1, max: 60)
    |> validate_length(:code, min: 1, max: 30)
    |> unique_constraint([:company_id, :code], name: :reimbursement_types_company_id_code_index)
  end

  defp normalize_code(nil), do: nil

  defp normalize_code(code) when is_binary(code) do
    code
    |> String.trim()
    |> String.downcase()
    |> String.replace(~r/[^a-z0-9]+/, "_")
    |> String.replace(~r/_+/, "_")
    |> String.trim("_")
  end
end
