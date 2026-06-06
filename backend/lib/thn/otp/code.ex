defmodule Thn.Otp.Code do
  use Ecto.Schema
  import Ecto.Changeset

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  schema "thn_otp_codes" do
    field :phone, :string
    field :code_hash, :string
    field :expires_at, :utc_datetime
    field :consumed_at, :utc_datetime
    field :attempts, :integer, default: 0
    field :purpose, :string, default: "login"
    timestamps(type: :utc_datetime)
  end

  def changeset(code, attrs) do
    code
    |> cast(attrs, [:phone, :code_hash, :expires_at, :consumed_at, :attempts, :purpose])
    |> validate_required([:phone, :code_hash, :expires_at])
  end
end
