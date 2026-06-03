defmodule Payroll.Documents.Document do
  use Ecto.Schema
  import Ecto.Changeset

  schema "documents" do
    field :owner_type, :string
    field :owner_id, :integer
    field :kind, :string
    field :title, :string
    field :path, :string
    field :mime, :string
    field :size_bytes, :integer
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(document, attrs) do
    document
    |> cast(attrs, [:owner_type, :owner_id, :kind, :title, :path, :mime, :size_bytes, :company_id])
    |> validate_required([:owner_type, :owner_id, :kind, :title, :path, :mime, :size_bytes, :company_id])
    |> validate_inclusion(
      :kind,
      ~w(pan aadhaar bank offer salary id_proof
         resume tenth twelfth degree tech_cert internship ojt experience
         other)
    )
  end
end
