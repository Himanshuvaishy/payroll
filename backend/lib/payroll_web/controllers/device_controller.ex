defmodule PayrollWeb.DeviceController do
  use PayrollWeb, :controller

  import Ecto.Query

  alias Payroll.Repo
  alias Payroll.Notifications.DeviceToken

  @doc """
  Mobile app calls this once per session after sign-in and again
  whenever the FCM token rotates. Upsert by fcm_token (which is
  globally unique per app install) — if the same token shows up
  with a different user_id (e.g. someone signed in on a shared
  phone), we re-point the row at the new user so we don't try to
  push notifications for the old account.

      POST /api/v1/devices/register
      Body: {"fcm_token": "...", "platform": "android", "app_version": "1.2.0"}
  """
  def register(%{assigns: %{scope: scope}} = conn, params) do
    user_id = scope.user.id
    fcm_token = params["fcm_token"]

    cond do
      not is_binary(fcm_token) or fcm_token == "" ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "fcm_token required"})

      String.length(fcm_token) > 4096 ->
        # FCM tokens are typically ~150-200 chars. Anything past
        # 4k is almost certainly malformed — drop it before it
        # bloats the table.
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "fcm_token too long"})

      true ->
        now = DateTime.utc_now() |> DateTime.truncate(:second)

        attrs = %{
          user_id: user_id,
          fcm_token: fcm_token,
          platform: params["platform"] || "android",
          app_version: params["app_version"],
          last_seen_at: now
        }

        case upsert_token(attrs) do
          {:ok, _row} ->
            # Best-effort cleanup of stale tokens for this user
            # (older than 30 days) so a user who swapped phones
            # doesn't get duplicate pushes to a dead handset.
            cutoff = DateTime.add(now, -30 * 24 * 3600, :second)

            from(d in DeviceToken,
              where: d.user_id == ^user_id and d.last_seen_at < ^cutoff
            )
            |> Repo.delete_all()

            json(conn, %{data: %{ok: true}})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: format_errors(cs)})
        end
    end
  end

  # Upsert on fcm_token. If a row already exists, refresh
  # user_id / app_version / last_seen_at so re-installs and
  # account switches both work without manual cleanup.
  defp upsert_token(attrs) do
    case Repo.get_by(DeviceToken, fcm_token: attrs.fcm_token) do
      nil ->
        %DeviceToken{}
        |> DeviceToken.changeset(attrs)
        |> Repo.insert()

      existing ->
        existing
        |> DeviceToken.changeset(attrs)
        |> Repo.update()
    end
  end

  defp format_errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {key, value}, acc ->
        String.replace(acc, "%{#{key}}", to_string(value))
      end)
    end)
  end
end
