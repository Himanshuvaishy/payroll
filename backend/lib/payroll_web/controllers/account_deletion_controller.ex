defmodule PayrollWeb.AccountDeletionController do
  @moduledoc """
  Public, unauthenticated endpoint backing the `/account-deletion` web page.

  Google Play's User Data policy requires any app that lets users create an
  account to offer a publicly reachable way to request deletion of the account
  and its data. This receives that request from the web form and notifies the
  team by SMS (via `Payroll.SMS`, the app's primary channel) so it can be
  verified and actioned manually — no account is touched automatically.

  Set `ACCOUNT_DELETION_SMS_TO` to the admin/owner phone (E.164, e.g. +9198...)
  that should receive these alerts. The route is rate-limited per IP in the
  router to prevent SMS abuse.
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
      notify_team(name, contact, reason)

      json(conn, %{
        ok: true,
        message:
          "Thanks — we've received your request. We'll verify it against your account and " <>
            "delete your account and personal data within 30 days, then confirm to you."
      })
    end
  end

  # Notifies the admin phone by SMS. The recipient is read at runtime so it can
  # be set via env on the release host. If it's missing or delivery fails the
  # request is logged at :error so it is never silently lost.
  defp notify_team(name, contact, reason) do
    to = System.get_env("ACCOUNT_DELETION_SMS_TO")
    who = if name == "", do: contact, else: "#{name} (#{contact})"
    short_reason = reason |> String.slice(0, 100) |> String.trim()
    reason_part = if short_reason == "", do: "", else: " Reason: #{short_reason}."

    body =
      "Amigo PayRoll: account-deletion request from #{who}.#{reason_part} " <>
        "Verify against the account and delete within 30 days."

    cond do
      to in [nil, ""] ->
        Logger.error(
          "[AccountDeletion] ACCOUNT_DELETION_SMS_TO not set — request NOT delivered. from=#{who}"
        )

        :no_recipient

      true ->
        case Payroll.SMS.send(to, body) do
          {:ok, _} = ok ->
            Logger.info("[AccountDeletion] request SMS sent for #{who}")
            ok

          {:error, err_reason} = err ->
            Logger.error(
              "[AccountDeletion] SMS delivery failed (#{inspect(err_reason)}) — request from #{who} NOT delivered"
            )

            err
        end
    end
  end
end
