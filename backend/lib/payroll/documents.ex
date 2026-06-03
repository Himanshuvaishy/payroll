defmodule Payroll.Documents do
  @moduledoc """
  Employee document storage — PAN, Aadhaar, bank proof, offer letter, etc.

  Files live on disk under `UPLOADS_ROOT/documents/{company_id}/{employee_id}/`
  and are served via nginx at `/uploads/documents/...`. The `documents` table
  stores metadata + the public URL.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.{Scope, Notifications}
  alias Payroll.Documents.Document
  alias Payroll.HR.Employee
  alias Payroll.Accounts.User

  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
  @public_path_prefix "/uploads"
  @max_bytes 5 * 1024 * 1024
  @allowed_mimes ~w(image/jpeg image/png image/webp application/pdf)

  def list_for_employee(%Scope{} = scope, employee_id) do
    from(d in Document,
      where:
        d.company_id == ^Scope.company_id(scope) and
          d.owner_type == "employee" and
          d.owner_id == ^employee_id,
      order_by: [desc: d.inserted_at]
    )
    |> Repo.all()
  end

  def list_for_company(%Scope{} = scope) do
    from(d in Document,
      where: d.company_id == ^Scope.company_id(scope),
      order_by: [desc: d.inserted_at]
    )
    |> Repo.all()
  end

  @doc """
  Save an uploaded file for an employee. Returns `{:ok, document}` or
  `{:error, reason}`.
  """
  def save_upload(%Scope{} = scope, employee_id, kind, %Plug.Upload{} = upload) do
    cond do
      kind not in ~w(pan aadhaar bank offer salary id_proof
                     resume tenth twelfth degree tech_cert internship ojt experience
                     other) ->
        {:error, "invalid kind"}

      to_string(upload.content_type) not in @allowed_mimes ->
        {:error, "only PDF or images (jpg/png/webp) accepted"}

      File.stat!(upload.path).size > @max_bytes ->
        {:error, "file too large (max 5 MB)"}

      true ->
        do_save(scope, employee_id, kind, upload)
    end
  end

  def save_upload(_, _, _, _), do: {:error, "file is required"}

  defp do_save(scope, employee_id, kind, upload) do
    company_id = Scope.company_id(scope)
    ext = ext_for(upload.content_type, upload.filename)
    ts = DateTime.utc_now() |> DateTime.to_unix(:millisecond)
    rand = :crypto.strong_rand_bytes(6) |> Base.url_encode64(padding: false)
    rel = "documents/#{company_id}/#{employee_id}/#{kind}-#{ts}-#{rand}.#{ext}"
    full = Path.join(@uploads_root, rel)
    File.mkdir_p!(Path.dirname(full))
    File.cp!(upload.path, full)
    size = File.stat!(full).size

    %Document{}
    |> Document.changeset(%{
      "owner_type" => "employee",
      "owner_id" => employee_id,
      "kind" => kind,
      "title" => upload.filename || "#{kind}.#{ext}",
      "path" => "#{@public_path_prefix}/#{rel}",
      "mime" => upload.content_type,
      "size_bytes" => size,
      "company_id" => company_id
    })
    |> Repo.insert()
  end

  defp ext_for(mime, filename) do
    case mime do
      "image/jpeg" -> "jpg"
      "image/png" -> "png"
      "image/webp" -> "webp"
      "application/pdf" -> "pdf"
      _ -> Path.extname(to_string(filename)) |> String.replace(".", "") |> case do
        "" -> "bin"
        e -> e
      end
    end
  end

  def delete(%Scope{} = scope, doc_id, current_employee_id, is_admin?) do
    case Repo.get(Document, doc_id) do
      nil ->
        {:error, :not_found}

      d ->
        cond do
          d.company_id != Scope.company_id(scope) ->
            {:error, :forbidden}

          not is_admin? and d.owner_id != current_employee_id ->
            {:error, :forbidden}

          true ->
            # If an admin is deleting SOMEONE ELSE's document (typical
            # "this PAN is unreadable / wrong" case), notify the owner
            # so they know to upload a replacement. No notification when
            # an employee deletes their own — they obviously already
            # know they did it.
            owner_user_id =
              if is_admin? and d.owner_id != current_employee_id do
                owner_user_id_for(d.owner_id)
              else
                nil
              end

            deleter_name = current_user_name(scope) || "Your manager"

            # delete file (ignore if missing)
            full =
              Path.join(@uploads_root, String.replace_prefix(d.path, @public_path_prefix <> "/", ""))

            _ = File.rm(full)

            with {:ok, deleted} <- Repo.delete(d) do
              if owner_user_id do
                Notifications.document_deleted(
                  owner_user_id,
                  Scope.company_id(scope),
                  d.kind,
                  d.title,
                  deleter_name
                )
              end

              {:ok, deleted}
            end
        end
    end
  end

  # Resolve an Employee.id → its User.id. Returns nil for display-only
  # employee records with no associated login user.
  defp owner_user_id_for(employee_id) when is_integer(employee_id) do
    Repo.one(from e in Employee, where: e.id == ^employee_id, select: e.user_id)
  end

  defp owner_user_id_for(_), do: nil

  defp current_user_name(%Scope{user: %User{name: n}}) when is_binary(n) and n != "", do: n
  defp current_user_name(_), do: nil
end
