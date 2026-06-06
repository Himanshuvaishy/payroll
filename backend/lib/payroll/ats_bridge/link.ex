defmodule Payroll.AtsBridge.Link do
  @moduledoc """
  One-to-one identity link between a payroll user (integer PK) and a
  THN ATS user (UUID PK). The first time a payroll user toggles into
  the ATS, AtsBridge ensures a row exists in this table — by matching
  on phone if a thn_users row already exists, or by provisioning a
  fresh thn_users row from the payroll user's name/phone/email.

  After that, every handshake is a quick `Repo.get_by` returning the
  same thn_user_id, so re-toggling is instantaneous.
  """

  use Ecto.Schema
  import Ecto.Changeset

  schema "thn_payroll_links" do
    field :payroll_user_id, :integer
    field :thn_user_id, Ecto.UUID
    field :linked_at, :utc_datetime

    timestamps(type: :utc_datetime)
  end

  def changeset(link, attrs) do
    link
    |> cast(attrs, [:payroll_user_id, :thn_user_id, :linked_at])
    |> validate_required([:payroll_user_id, :thn_user_id, :linked_at])
    |> unique_constraint(:payroll_user_id)
    |> unique_constraint(:thn_user_id)
  end
end
