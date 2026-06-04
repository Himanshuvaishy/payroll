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
  require Logger

  alias Payroll.HR.{Templates, Template}
  alias Payroll.Scope

  # 10 MB cap on attachments — well above any expected JD / offer
  # letter PDF, but small enough that uploads finish in seconds on
  # 4G. Crank up if HR starts uploading multi-page bid documents.
  @max_attachment_bytes 10 * 1024 * 1024
  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
  @public_path_prefix "/uploads"

  # PDF + image only. DOC / DOCX dropped 2026-06-04 because the
  # client-side "Download as PDF" pipeline uses jsPDF, which can
  # render text + image content into a PDF but cannot parse a
  # Word document. Forcing PDF/image uploads keeps every attachment
  # both previewable inline (View button) AND PDF-exportable
  # without server-side LibreOffice or any conversion process.
  @allowed_attachment_mimes [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp"
  ]

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      json(conn, %{
        data: Enum.map(Templates.list(scope), &render_template/1),
        meta: %{
          # Built-in starters + any custom teams/categories the
          # admin created via "+ New team" / "+ New category" on
          # the template form. Frontend uses `teams` for the top-
          # level filter row and `categories` for the sub-category
          # row that drills down inside a selected team.
          teams: Templates.list_teams(scope),
          categories: Templates.list_categories(scope),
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

  @doc """
  POST /admin/templates/reorder — bulk-update sort_order from the
  drag-drop UI on /admin/templates. Body:
    {"items": [{"id": 12, "sort_order": 0}, {"id": 5, "sort_order": 1}, …]}

  Owner/admin/hr only (Scope.viewer?). Scope-guarded inside
  Templates.reorder so a row from a sibling tenant is ignored even
  if its id sneaks into the payload.
  """
  def reorder(%{assigns: %{scope: scope}} = conn, %{"items" => items}) when is_list(items) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      case Templates.reorder(scope, items) do
        {:ok, count} -> json(conn, %{ok: true, updated: count})
        {:error, _} ->
          conn |> put_status(:bad_request) |> json(%{error: "reorder_failed"})
      end
    end
  end

  def reorder(conn, _) do
    conn
    |> put_status(:bad_request)
    |> json(%{error: "items_required", message: "Body must include an `items` array of {id, sort_order}."})
  end

  @doc """
  POST /admin/templates/:id/attachment — multipart upload, field
  name "file". Replaces any existing attachment on this template
  (the old file is left on disk so a re-upload is recoverable in
  practice; cleanup is manual). Returns the updated template.

  Limits:
    * 10 MB max
    * Allowed MIMEs: PDF, JPEG, PNG, WEBP, DOC/DOCX
  """
  def upload_attachment(%{assigns: %{scope: scope}} = conn, %{"id" => id, "file" => upload}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      try do
        t = Templates.get!(scope, id)

        case save_attachment(upload, t.id) do
          {:ok, public_path, filename, mime, size} ->
            case Templates.update(scope, id, %{
                   "attachment_path" => public_path,
                   "attachment_filename" => filename,
                   "attachment_mime" => mime,
                   "attachment_size_bytes" => size
                 }) do
              {:ok, updated} -> json(conn, %{data: render_template(updated)})

              {:error, cs} ->
                conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
            end

          {:error, msg} ->
            conn |> put_status(:bad_request) |> json(%{error: msg})
        end
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  def upload_attachment(conn, _) do
    conn
    |> put_status(:bad_request)
    |> json(%{error: "missing_file", message: "Attach a file in the multipart field 'file'."})
  end

  @doc """
  DELETE /admin/templates/:id/attachment — clears the attachment
  metadata. Leaves the underlying file on disk so a manual recovery
  is possible (same pattern as user avatar).
  """
  def delete_attachment(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "viewer_only"})
    else
      try do
        case Templates.update(scope, id, %{
               "attachment_path" => nil,
               "attachment_filename" => nil,
               "attachment_mime" => nil,
               "attachment_size_bytes" => nil
             }) do
          {:ok, updated} -> json(conn, %{data: render_template(updated)})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
      rescue
        Ecto.NoResultsError ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})
      end
    end
  end

  defp save_attachment(%Plug.Upload{path: tmp, content_type: ct, filename: original}, template_id) do
    mime = to_string(ct)
    size = File.stat!(tmp).size

    cond do
      mime not in @allowed_attachment_mimes ->
        {:error,
         "Unsupported file type. Allowed: PDF, JPEG, PNG, WEBP, DOC/DOCX. Got: #{mime}"}

      size > @max_attachment_bytes ->
        {:error, "File too large. Max #{div(@max_attachment_bytes, 1024 * 1024)} MB."}

      true ->
        ext = String.downcase(Path.extname(to_string(original)))
        ext = if ext == "", do: ext_from_mime(mime), else: ext

        ts = DateTime.utc_now() |> DateTime.to_unix(:millisecond)
        rand = :crypto.strong_rand_bytes(6) |> Base.url_encode64(padding: false)
        rel = "template-attachments/#{template_id}/#{ts}-#{rand}#{ext}"
        full = Path.join(@uploads_root, rel)
        File.mkdir_p!(Path.dirname(full))
        File.cp!(tmp, full)

        public = "#{@public_path_prefix}/#{rel}"
        # Strip any path components from the user-supplied filename so
        # we don't accept "../../etc/passwd" as the display name.
        clean_name = Path.basename(to_string(original))
        {:ok, public, clean_name, mime, size}
    end
  end

  defp save_attachment(_, _), do: {:error, "Attachment file is required."}

  defp ext_from_mime("application/pdf"), do: ".pdf"
  defp ext_from_mime("image/jpeg"), do: ".jpg"
  defp ext_from_mime("image/png"), do: ".png"
  defp ext_from_mime("image/webp"), do: ".webp"
  defp ext_from_mime("application/msword"), do: ".doc"
  defp ext_from_mime("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), do: ".docx"
  defp ext_from_mime(_), do: ""

  defp render_template(%Template{} = t) do
    %{
      id: t.id,
      code: t.code,
      title: t.title,
      team: t.team || "kitchen_team",
      category: t.category,
      body: t.body,
      channel: t.channel,
      active: t.active,
      attachment_path: t.attachment_path,
      attachment_filename: t.attachment_filename,
      attachment_mime: t.attachment_mime,
      attachment_size_bytes: t.attachment_size_bytes,
      sort_order: t.sort_order,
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
