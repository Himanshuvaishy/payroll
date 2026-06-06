defmodule Thn.Uploads do
  @moduledoc """
  Local-disk upload handler. Saves files under priv/static/uploads and
  returns a public URL (served by Plug.Static at /uploads/*).
  Swap to S3 in prod via runtime config.
  """

  @allowed_resume_ext ~w(.pdf .doc .docx)
  @allowed_image_ext ~w(.jpg .jpeg .png .webp)
  @allowed_job_attachment_ext ~w(.pdf .doc .docx .txt .png .jpg .jpeg)
  @max_resume_bytes 5_000_000
  @max_image_bytes 3_000_000
  @max_job_attachment_bytes 10_000_000

  def save_resume(%Plug.Upload{} = upload, user_id) do
    save(upload, %{
      subdir: "resumes/#{user_id}",
      allowed_ext: @allowed_resume_ext,
      max_bytes: @max_resume_bytes
    })
  end

  def save_picture(%Plug.Upload{} = upload, user_id) do
    save(upload, %{
      subdir: "pictures/#{user_id}",
      allowed_ext: @allowed_image_ext,
      max_bytes: @max_image_bytes
    })
  end

  def save_job_attachment(%Plug.Upload{} = upload, company_id) do
    save(upload, %{
      subdir: "job-attachments/#{company_id}",
      allowed_ext: @allowed_job_attachment_ext,
      max_bytes: @max_job_attachment_bytes
    })
  end

  def save_company_logo(%Plug.Upload{} = upload, company_id) do
    save(upload, %{
      subdir: "company-logos/#{company_id}",
      allowed_ext: @allowed_image_ext,
      max_bytes: @max_image_bytes
    })
  end

  defp save(%Plug.Upload{filename: filename, path: tmp_path}, opts) do
    ext = filename |> Path.extname() |> String.downcase()

    with :ok <- check_ext(ext, opts.allowed_ext),
         {:ok, %{size: size}} <- File.stat(tmp_path),
         :ok <- check_size(size, opts.max_bytes) do
      cfg = Application.get_env(:thn, :uploads, [])
      base = Keyword.get(cfg, :local_dir, "priv/static/uploads")
      prefix = Keyword.get(cfg, :public_url_prefix, "/uploads")

      dir = Path.join(base, opts.subdir)
      File.mkdir_p!(dir)
      new_name = "#{:os.system_time(:millisecond)}-#{safe_name(filename)}"
      dest = Path.join(dir, new_name)
      File.cp!(tmp_path, dest)
      url = Path.join([prefix, opts.subdir, new_name]) |> String.replace("\\", "/")
      {:ok, url}
    end
  end

  defp check_ext(ext, allowed) do
    if ext in allowed, do: :ok, else: {:error, :unsupported_file_type}
  end

  defp check_size(size, max) do
    if size <= max, do: :ok, else: {:error, :file_too_large}
  end

  defp safe_name(filename) do
    filename
    |> Path.basename()
    |> String.replace(~r/[^a-zA-Z0-9._-]/, "_")
  end
end
