defmodule ThnWeb.Employer.JobController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Companies, Jobs, Uploads, Applications}
  alias ThnWeb.JSONHelpers

  def index(conn, _params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        list = Jobs.list_jobs(company_id: company.id, include_drafts: true, include_expired: true)
        stats = Applications.stats_for_company(company.id)

        json(conn, %{
          data:
            Enum.map(list, fn j ->
              JSONHelpers.job(j)
              |> Map.put(:applicant_stats, Map.get(stats, j.id, %{total: 0, new: 0}))
            end)
        })
    end
  end

  def show(conn, %{"id" => id}) do
    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        guard(conn, job, fn ->
          count = Applications.count_for_job(job.id)
          json(conn, %{data: JSONHelpers.job(job) |> Map.put(:applicants_count, count)})
        end)
    end
  end

  def create(conn, params) do
    user = Guardian.Plug.current_resource(conn)
    questions = params["screening_questions"] || []
    job_attrs = params |> Map.drop(["screening_questions"])

    case current_company(conn) do
      nil ->
        conn |> put_status(400) |> json(%{error: "no_company", message: "Set up company first"})

      company ->
        attrs =
          job_attrs
          |> Map.put("company_id", company.id)
          |> Map.put("posted_by_user_id", user.id)

        case Jobs.create_job(attrs) do
          {:ok, job} ->
            _ = Jobs.replace_screening_questions(job.id, questions)
            job = Jobs.get_job(job.id)
            conn |> put_status(201) |> json(%{data: JSONHelpers.job(job)})

          {:error, cs} ->
            # Log the actual changeset error so we can diagnose generic
            # 422 "validation" failures from the droplet logs without
            # needing the user to send the response body. Repro: Om
            # 2026-06-09 — couldn't save a new "software developer" job
            # and the frontend just showed "validation".
            require Logger
            Logger.warning(
              "[Jobs.create] validation failed: #{inspect(errors(cs))} " <>
                "attrs=#{inspect(Map.drop(attrs, ~w(description requirements benefits)))}"
            )

            conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
        end
    end
  end

  def update(conn, %{"id" => id} = params) do
    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        guard(conn, job, fn ->
          questions = params["screening_questions"]
          job_attrs = params |> Map.drop(["id", "screening_questions"])

          case Jobs.update_job(job, job_attrs) do
            {:ok, j} ->
              if is_list(questions), do: Jobs.replace_screening_questions(j.id, questions)
              j = Jobs.get_job(j.id)
              json(conn, %{data: JSONHelpers.job(j)})

            {:error, cs} ->
              conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  def delete(conn, %{"id" => id}) do
    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        guard(conn, job, fn ->
          # Deleting a job cascades (FK on_delete: :delete_all) to its
          # applications + screening questions + their answers/interviews.
          # Surface the count so the UI can warn before nuking candidates.
          # Per ATS CRUD audit 2026-06-25.
          count = Applications.count_for_job(job.id)
          {:ok, _} = Jobs.delete_job(job)
          json(conn, %{ok: true, deleted_applications: count})
        end)
    end
  end

  def publish(conn, %{"id" => id}) do
    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        guard(conn, job, fn ->
          {:ok, j} = Jobs.publish(job)
          j = Jobs.get_job(j.id)
          json(conn, %{data: JSONHelpers.job(j)})
        end)
    end
  end

  def close(conn, %{"id" => id}) do
    case Jobs.get_job(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      job ->
        guard(conn, job, fn ->
          {:ok, j} = Jobs.close(job)
          j = Jobs.get_job(j.id)
          json(conn, %{data: JSONHelpers.job(j)})
        end)
    end
  end

  @doc """
  POST /api/employer/jobs/attachments  multipart: file
  Uploads a single file scoped to the employer's company and returns
  `{url, name, content_type, size}`. The frontend appends this object to the
  job's `attachments.items` array on create/update.
  """
  def upload_attachment(conn, %{"file" => %Plug.Upload{} = upload}) do
    case current_company(conn) do
      nil ->
        conn |> put_status(400) |> json(%{error: "no_company"})

      company ->
        case Uploads.save_job_attachment(upload, company.id) do
          {:ok, url} ->
            {:ok, %{size: size}} = File.stat(upload.path)

            json(conn, %{
              data: %{
                url: url,
                name: upload.filename,
                content_type: upload.content_type,
                size: size
              }
            })

          {:error, reason} ->
            conn |> put_status(400) |> json(%{error: to_string(reason)})
        end
    end
  end

  def upload_attachment(conn, _),
    do: conn |> put_status(400) |> json(%{error: "missing_file"})

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)
    case Companies.get_employer_profile_for_user(user.id) do
      nil -> nil
      ep -> ep.company
    end
  end

  defp guard(conn, job, fun) do
    case current_company(conn) do
      %{id: cid} when cid == job.company_id -> fun.()
      _ -> conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
