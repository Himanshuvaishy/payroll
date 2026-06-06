defmodule Thn.Guardian do
  use Guardian, otp_app: :thn

  alias Thn.Accounts

  def subject_for_token(%{id: id}, _claims), do: {:ok, to_string(id)}
  def subject_for_token(_, _), do: {:error, :no_subject}

  def resource_from_claims(%{"sub" => id}) do
    case Accounts.get_user(id) do
      nil ->
        {:error, :user_not_found}

      %{active: false} ->
        # User has been disabled by an admin (Accounts.update_user sets
        # active=false). Reject any token they hold so the disable takes
        # effect immediately, not at the 30-day TTL boundary.
        {:error, :user_disabled}

      user ->
        {:ok, user}
    end
  end

  def resource_from_claims(_), do: {:error, :no_claims}
end
