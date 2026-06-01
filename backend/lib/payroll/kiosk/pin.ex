defmodule Payroll.Kiosk.Pin do
  @moduledoc """
  Per-employee PIN used by Kiosk Mode. The plaintext PIN is never
  stored — only its Pbkdf2 hash. Failed-attempt tracking + lockout
  window deter brute-force from a shared kiosk device.

  See `Payroll.Kiosk` for verify / set / reset.
  """

  use Ecto.Schema
  import Ecto.Changeset

  schema "employee_pins" do
    field :hashed_pin, :string
    field :failed_attempts, :integer, default: 0
    field :locked_until, :utc_datetime
    # virtual — never written to DB, used only to feed the changeset
    field :pin, :string, virtual: true

    belongs_to :employee, Payroll.HR.Employee

    timestamps(type: :utc_datetime)
  end

  @doc """
  Build a changeset that hashes the plaintext `pin` into `hashed_pin`.
  Used for both creation and reset.
  """
  def changeset(pin, attrs) do
    pin
    |> cast(attrs, [:employee_id, :pin, :failed_attempts, :locked_until])
    |> validate_required([:employee_id, :pin])
    |> validate_format(:pin, ~r/^\d{4,6}$/, message: "must be 4-6 digits")
    |> hash_pin()
    |> unique_constraint(:employee_id)
  end

  defp hash_pin(%Ecto.Changeset{valid?: true, changes: %{pin: plain}} = cs) do
    cs
    |> put_change(:hashed_pin, Pbkdf2.hash_pwd_salt(plain))
    |> delete_change(:pin)
  end

  defp hash_pin(cs), do: cs
end
