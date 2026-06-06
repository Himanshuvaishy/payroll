defmodule ThnWeb.Employer.JdController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.Jds

  @max_upload_bytes 10 * 1024 * 1024  # 10 MB hard cap on JD uploads

  @doc """
  POST /api/employer/jobs/parse-jd

  Two ways to call:

    1. multipart/form-data with field "file" — a PDF, DOCX, or .txt
    2. application/json with body %{"text": "..."} — pasted JD text

  Returns:
    200 %{"data" => extracted_fields_map}
    400 / 415 / 422 on bad input
    503 %{"error" => "not_configured"} if ANTHROPIC_API_KEY isn't set
  """
  def parse(conn, %{"file" => %Plug.Upload{path: path, content_type: mime, filename: name}}) do
    case File.stat(path) do
      {:ok, %{size: size}} when size > @max_upload_bytes ->
        conn |> put_status(413) |> json(%{error: "file_too_large", max_bytes: @max_upload_bytes})

      {:ok, _} ->
        with {:ok, bin} <- File.read(path),
             {:ok, text} <- Jds.extract_text(bin, mime || infer_mime(name)) do
          do_parse(conn, text)
        else
          {:error, {:unsupported_mime, m}} ->
            conn |> put_status(415) |> json(%{error: "unsupported_mime", mime: m})

          {:error, :pdftotext_missing} ->
            conn |> put_status(503) |> json(%{
              error: "pdftotext_missing",
              message: "PDF support requires `pdftotext` on the host. apt-get install poppler-utils."
            })

          {:error, :zip_bomb} ->
            conn |> put_status(413) |> json(%{
              error: "zip_bomb",
              message: "That Word document decompresses to a suspiciously large size. Refusing to process it."
            })

          {:error, reason} ->
            conn |> put_status(422) |> json(%{error: "extract_failed", reason: inspect(reason)})
        end

      {:error, _} ->
        conn |> put_status(400) |> json(%{error: "upload_unreadable"})
    end
  end

  def parse(conn, %{"text" => text}) when is_binary(text) do
    case Jds.from_text(text) do
      {:ok, normalised} -> do_parse(conn, normalised)
      {:error, reason} -> conn |> put_status(422) |> json(%{error: "extract_failed", reason: inspect(reason)})
    end
  end

  def parse(conn, _params) do
    conn
    |> put_status(400)
    |> json(%{error: "bad_request", message: "Expected multipart field `file` or JSON body with `text`."})
  end

  defp do_parse(conn, text) do
    case Jds.parse(text) do
      {:ok, fields} ->
        json(conn, %{data: fields})

      {:error, :not_configured} ->
        conn
        |> put_status(503)
        |> json(%{
          error: "not_configured",
          message: "AI extraction isn't configured on this server (ANTHROPIC_API_KEY missing). You can still fill the wizard manually."
        })

      {:error, :empty_input} ->
        conn |> put_status(422) |> json(%{error: "empty_input"})

      {:error, {:api_error, status, _body}} ->
        conn |> put_status(502) |> json(%{error: "ai_api_error", status: status})

      {:error, {:transport, _reason}} ->
        conn |> put_status(502) |> json(%{error: "ai_transport_error"})

      {:error, reason} ->
        conn |> put_status(500) |> json(%{error: "parse_failed", reason: inspect(reason)})
    end
  end

  # Browsers sometimes send the wrong (or no) content-type on uploads.
  # Fall back to the filename extension when that happens.
  defp infer_mime(name) when is_binary(name) do
    ext = name |> Path.extname() |> String.downcase()
    case ext do
      ".pdf" -> "application/pdf"
      ".docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      ".doc" -> "application/msword"
      ".txt" -> "text/plain"
      ".md" -> "text/markdown"
      _ -> "application/octet-stream"
    end
  end
  defp infer_mime(_), do: "application/octet-stream"
end
