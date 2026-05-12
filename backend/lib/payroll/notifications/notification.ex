defmodule Payroll.Notifications.Notification do
  use Ecto.Schema
  import Ecto.Changeset

  schema "notifications" do
    field :type, :string
    field :title, :string
    field :body, :string
    field :data, :map, default: %{}
    field :read_at, :utc_datetime

    belongs_to :user, Payroll.Accounts.User
    belongs_to :company, Payroll.Accounts.Company

    timestamps(type: :utc_datetime)
  end

  def changeset(n, attrs) do
    n
    |> cast(attrs, [:user_id, :company_id, :type, :title, :body, :data, :read_at])
    |> validate_required([:user_id, :company_id, :type, :title])
  end
end
