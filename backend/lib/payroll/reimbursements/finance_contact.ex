defmodule Payroll.Reimbursements.FinanceContact do
  use Ecto.Schema
  import Ecto.Changeset

  schema "finance_contacts" do
    field :name, :string
    field :phone, :string
    field :active, :boolean, default: true
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  def changeset(contact, attrs) do
    contact
    |> cast(attrs, [:name, :phone, :active, :company_id])
    |> validate_required([:name, :phone, :company_id])
    |> update_change(:phone, &normalize_phone/1)
    |> validate_length(:name, min: 1, max: 60)
    |> validate_phone()
  end

  defp normalize_phone(nil), do: nil

  defp normalize_phone(phone) when is_binary(phone) do
    phone
    |> String.trim()
    |> String.replace(~r/[\s\-()]/, "")
  end

  defp validate_phone(changeset) do
    case get_field(changeset, :phone) do
      p when is_binary(p) and byte_size(p) >= 7 -> changeset
      _ -> add_error(changeset, :phone, "must be a valid phone number")
    end
  end
end
