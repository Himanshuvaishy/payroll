defmodule Payroll.Notifications.DeviceToken do
  use Ecto.Schema
  import Ecto.Changeset

  schema "device_tokens" do
    field :fcm_token, :string
    field :platform, :string, default: "android"
    field :app_version, :string
    field :last_seen_at, :utc_datetime

    belongs_to :user, Payroll.Accounts.User

    timestamps(type: :utc_datetime)
  end

  @fields [:user_id, :fcm_token, :platform, :app_version, :last_seen_at]

  def changeset(token, attrs) do
    token
    |> cast(attrs, @fields)
    |> validate_required([:user_id, :fcm_token, :last_seen_at])
    |> validate_inclusion(:platform, ~w(android ios web))
    |> unique_constraint(:fcm_token)
  end
end
