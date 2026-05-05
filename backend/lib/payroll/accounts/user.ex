defmodule Payroll.Accounts.User do
  use Ecto.Schema
  import Ecto.Changeset

  schema "users" do
    field :email, :string
    field :hashed_password, :string
    field :name, :string
    field :phone, :string
    field :confirmed_at, :utc_datetime

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(user, attrs) do
    user
    |> cast(attrs, [:email, :hashed_password, :name, :phone, :confirmed_at])
    |> validate_required([:email, :hashed_password, :name, :phone, :confirmed_at])
    |> unique_constraint(:email)
  end
end
