defmodule PayrollWeb.NotificationController do
  use PayrollWeb, :controller

  alias Payroll.Notifications

  def index(%{assigns: %{current_user: user}} = conn, params) do
    only_unread? = params["unread"] == "true"
    items = Notifications.list_for_user(user.id, unread_only: only_unread?)
    json(conn, %{data: Enum.map(items, &render_notif/1), unread_count: Notifications.unread_count(user.id)})
  end

  def unread_count(%{assigns: %{current_user: user}} = conn, _params) do
    json(conn, %{data: %{count: Notifications.unread_count(user.id)}})
  end

  def mark_read(%{assigns: %{current_user: user}} = conn, %{"id" => id}) do
    case Notifications.mark_read(id, user.id) do
      {:ok, n} -> json(conn, %{data: render_notif(n)})
      {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
      _ -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_update"})
    end
  end

  def mark_all_read(%{assigns: %{current_user: user}} = conn, _params) do
    {:ok, n} = Notifications.mark_all_read(user.id)
    json(conn, %{data: %{marked: n}})
  end

  defp render_notif(n) do
    %{
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      data: n.data,
      read_at: n.read_at,
      inserted_at: n.inserted_at
    }
  end
end
