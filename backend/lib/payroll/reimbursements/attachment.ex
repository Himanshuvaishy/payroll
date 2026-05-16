defmodule Payroll.Reimbursements.Attachment do
  use Ecto.Schema
  import Ecto.Changeset

  schema "claim_attachments" do
    field :title, :string
    field :path, :string
    field :mime, :string
    field :size_bytes, :integer

    belongs_to :claim, Payroll.Reimbursements.Claim

    timestamps(type: :utc_datetime)
  end

  def changeset(attachment, attrs) do
    attachment
    |> cast(attrs, [:claim_id, :title, :path, :mime, :size_bytes])
    |> validate_required([:claim_id, :title, :path, :mime, :size_bytes])
  end
end
