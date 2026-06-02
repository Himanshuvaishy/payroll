defmodule PayrollWeb.AdminTemplateController do
  @moduledoc """
  HR message templates — list / create / show / update / delete.
  Viewer-gated (owner / admin / hr can manage; regular employees
  can't reach this surface at all). Future endpoints (Phase 2) will
  layer in /preview and /send for per-employee message firing.

  Routes (admin pipeline, /api/v1/admin/templates):

      GET    /                  ← list
      POST   /                  ← create
      GET    /:id               ← detail
      PATCH  /:id  /  PUT /:id  ← update
      DELETE /:id               ← delete
      POST   /:id/preview       ← render body with merge data (Phase 2)
  """

  use PayrollWeb, :controller

  alias Payroll.HR.{Templates, Template}
  alias Payroll.Scope

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      json(conn, %{
        data: Enum.map(Templates.list(scope), &render_template/1),
        meta: %{
          categories: Template.categories(),
          channels: Template.channels()
        }
      })
    end
  end

  def show(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      try do
        json(conn, %{data: render_template(Templates.get!(scope, id))})
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      case Templates.create(scope, params) do
        {:ok, t} ->
          conn |> put_status(:created) |> json(%{data: render_template(t)})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      attrs = Map.delete(params, "id")

      try do
        case Templates.update(scope, id, attrs) do
          {:ok, t} -> json(conn, %{data: render_template(t)})
          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  def delete(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      try do
        case Templates.delete(scope, id) do
          {:ok, _} -> send_resp(conn, :no_content, "")
          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  @doc """
  Render the template body against a sample employee. Used by the
  edit page to show a live preview as the admin types. Sample data
  is whatever the client posts as `merge` — keeps the backend dumb
  and avoids leaking employee fields to viewers who shouldn't see
  them (the client only includes fields it already has access to).
  """
  def preview(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      merge = Map.get(params, "merge", %{})

      try do
        t = Templates.get!(scope, id)
        rendered = Templates.render(t.body, merge)
        json(conn, %{data: %{rendered: rendered}})
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  defp render_template(%Template{} = t) do
    %{
      id: t.id,
      code: t.code,
      title: t.title,
      category: t.category,
      body: t.body,
      channel: t.channel,
      active: t.active,
      inserted_at: t.inserted_at,
      updated_at: t.updated_at
    }
  end

  defp errors(%Ecto.Changeset{} = cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc ->
        String.replace(acc, "%{#{k}}", to_string(v))
      end)
    end)
  end
end
