defmodule PayrollWeb.AccountDeletionController do
  @moduledoc """
  Public, unauthenticated endpoint backing the `/account-deletion` web page.

  Google Play's User Data policy requires any app that lets users create an
  account to offer a publicly reachable way to request deletion of the account
  and its data. This receives the request from the web form and raises an
  in-app notification for the owners/admins of the requester's company (via
  `Payroll.Notifications`) so it can be verified and actioned manually — no
  account is touched automatically. The route is rate-limited per IP in the
  router to prevent abuse.
  """
  use PayrollWeb, :controller
  require Logger

  def create(conn, params) do
    name = params |> Map.get("name", "") |> to_string() |> String.trim()
    contact = params |> Map.get("contact", "") |> to_string() |> String.trim()
    reason = params |> Map.get("reason", "") |> to_string() |> String.trim()

    if contact == "" do
      conn
      |> put_status(:unprocessable_entity)
      |> json(%{
        error: "contact_required",
        message: "Please enter the email or phone number on your account."
      })
    else
      log_outcome(contact, Payroll.Notifications.account_deletion_requested(contact, name, reason))

      json(conn, %{
        ok: true,
        message:
          "Thanks — we've received your request. We'll verify it against your account and " <>
            "delete your account and personal data within 30 days, then confirm to you."
      })
    end
  end

  # Always returns the same success message to the requester (we never reveal
  # whether an account exists). The outcome is logged for the team.
  defp log_outcome(contact, {:ok, n}) when n > 0,
    do: Logger.info("[AccountDeletion] notified #{n} admin(s) of request from #{contact}")

  defp log_outcome(contact, {:ok, 0}),
    do:
      Logger.error(
        "[AccountDeletion] #{contact} matched a user with no active company — handle manually"
      )

  defp log_outcome(contact, :no_account),
    do: Logger.info("[AccountDeletion] #{contact} matched no account — nothing to delete")
end
