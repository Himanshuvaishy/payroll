defmodule ThnWeb.Employer.ApplicantController do
  use Phoenix.Controller, formats: [:json]
  alias Thn.{Applications, Companies, Candidates}
  alias Payroll.Repo
  alias ThnWeb.JSONHelpers

  def index(conn, params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        list =
          Applications.list_for_company(company.id,
            status: params["status"],
            job_id: params["job_id"]
          )

        # Pre-compute the set of candidates with any no-show application
        # at this company in one query so each row's has_prior_no_show
        # flag is O(1) lookup rather than N+1. Powers the ⚠ chip on
        # Pipeline + Applicants list views (Divya 2026-06-10).
        no_show_ids = Applications.candidate_ids_with_no_show(company.id)

        json(conn, %{
          data:
            Enum.map(list, fn a ->
              has_prior =
                a.candidate_user_id != nil and
                  MapSet.member?(no_show_ids, a.candidate_user_id) and
                  a.status not in ["no_show_for_trial", "no_show"]

              JSONHelpers.application(a)
              |> Map.put(:has_prior_no_show, has_prior)
            end)
        })
    end
  end

  @doc """
  GET /api/employer/applicants/database
  Returns one row per unique candidate (de-duped by email, falling back to
  phone for emailless accounts), with every application that candidate has
  submitted to any of this employer's jobs.
  """
  def database(conn, _params) do
    case current_company(conn) do
      nil ->
        json(conn, %{data: []})

      company ->
        groups = Applications.database_for_company(company.id)

        json(conn, %{
          data:
            Enum.map(groups, fn g ->
              %{
                candidate: JSONHelpers.user(g.candidate),
                total: g.total,
                latest_applied_at: g.latest_applied_at,
                applications: Enum.map(g.applications, &JSONHelpers.application/1)
              }
            end)
        })
    end
  end

  def show(conn, %{"id" => id}) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          {:ok, a} = Applications.mark_seen(a)
          a = Applications.get(a.id)
          profile = Candidates.get_profile_by_user(a.candidate_user_id)
          # Surface prior applications by the same candidate at this
          # company so the admin sees outcomes like "No Show for
          # Trial" before deciding what to do with the current
          # application. Replaces the auto-blacklist rule manager
          # reversed on 2026-06-09.
          history = Applications.candidate_history(a)

          json(conn, %{
            data: JSONHelpers.application(a),
            candidate_profile: JSONHelpers.candidate_profile(profile),
            history: Enum.map(history, &JSONHelpers.application/1)
          })
        end)
    end
  end

  def update_note(conn, %{"id" => id} = params) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          # Optimistic lock — caller passes the `updated_at` value they saw
          # when they opened the editor. If someone else has saved notes
          # since, the request is rejected with the current state so the
          # caller can refresh and decide rather than silently overwriting.
          result =
            Applications.update_notes(a, params["notes"],
              expected_updated_at: params["expected_updated_at"] || :skip
            )

          case result do
            {:ok, updated} ->
              json(conn, %{data: JSONHelpers.application(updated)})

            {:error, :stale, current} ->
              conn
              |> put_status(409)
              |> json(%{
                error: "stale",
                message: "Someone else updated this note. Reload to see the latest version.",
                current: JSONHelpers.application(current)
              })

            {:error, cs} ->
              conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  def update_status(conn, %{"id" => id, "status" => status}) do
    user = Guardian.Plug.current_resource(conn)

    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          case Applications.update_status(a, status, user.id) do
            {:ok, updated} -> json(conn, %{data: JSONHelpers.application(updated)})
            {:error, cs} -> conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
          end
        end)
    end
  end

  @doc """
  Reassign an application to a different job within the same company.
  Useful for candidates added through the "Other (Decide later)" bucket —
  HR sources them first, picks the actual role later. Also covers the
  general "I assigned the wrong job" mistake.

  PUT /api/ats/employer/applicants/:id/job
    { "job_id": "<uuid>" }

  Constraints:
    * target job must belong to the SAME company (defense vs cross-tenant)
    * target job must exist
    * no-op (200 OK) if it's the same job — keeps the UI's save-only-when-changed
      flow cheap
  """
  def reassign_job(conn, %{"id" => id, "job_id" => job_id}) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          cond do
            a.job_id == job_id ->
              json(conn, %{data: JSONHelpers.application(a)})

            true ->
              case Repo.get(Thn.Jobs.Job, job_id) do
                nil ->
                  conn |> put_status(404) |> json(%{error: "job_not_found"})

                %{company_id: target_cid} when target_cid != a.job.company_id ->
                  conn |> put_status(403) |> json(%{error: "cross_company"})

                _job ->
                  a
                  |> Ecto.Changeset.change(%{job_id: job_id})
                  |> Repo.update()
                  |> case do
                    {:ok, updated} ->
                      updated = Repo.preload(updated, [:job, candidate: [:profile]], force: true)
                      json(conn, %{data: JSONHelpers.application(updated)})

                    {:error, cs} ->
                      conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})
                  end
              end
          end
        end)
    end
  end

  def reassign_job(conn, _params) do
    conn |> put_status(422) |> json(%{error: "job_id_required"})
  end

  @doc """
  Mark-as-Joined endpoint. Hands a hired/accepted candidate over to
  payroll via Payroll.AtsBridge.onboard/2 — creates a payroll users +
  memberships + employees + (optional) salary_structures row, stamps
  the THN application with `status="joined"` + `payroll_employee_id`,
  and SMSes the employee an OTP welcome.

  POST /api/ats/employer/applicants/:id/onboard
    { team: "kitchen", shift: "morning", date_of_joining: "2026-06-06",
      position: "Commis Chef", salary: "35000",
      employee_code: "TSH-018"  // optional, auto-suggested if omitted
      probation_days: 90,        // optional
      send_welcome_sms: true,    // optional, default true
      company_id: 1              // optional, defaults to 1
    }

  Returns the newly-created payroll employee_id + employee_code so the
  frontend can deep-link to /admin/employees/:id.
  """
  def onboard(conn, %{"id" => id} = params) do
    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          opts = %{
            team: params["team"],
            shift: params["shift"],
            date_of_joining: params["date_of_joining"],
            position: params["position"],
            salary: params["salary"],
            employee_code: params["employee_code"],
            probation_days: params["probation_days"],
            send_welcome_sms: Map.get(params, "send_welcome_sms", true),
            company_id: params["company_id"] || 1
          }

          case Payroll.AtsBridge.onboard(a.id, opts) do
            {:ok, %Payroll.HR.Employee{} = emp} ->
              json(conn, %{
                ok: true,
                employee: %{
                  id: emp.id,
                  employee_code: emp.employee_code,
                  date_of_joining: emp.date_of_joining,
                  shift: emp.shift,
                  status: emp.status
                }
              })

            {:error, {:already_joined, eid}} ->
              conn
              |> put_status(409)
              |> json(%{error: "already_joined", existing_employee_id: eid})

            {:error, {:invalid_state, status}} ->
              conn
              |> put_status(422)
              |> json(%{error: "invalid_state", current_status: status,
                        hint: "Application must be in offered/accepted/hired state before onboarding."})

            {:error, :team_not_found} ->
              conn
              |> put_status(422)
              |> json(%{error: "team_not_found",
                        hint: "team must match an existing department (Kitchen / Tech / HR / Ops)."})

            {:error, :application_not_found} ->
              conn |> put_status(404) |> json(%{error: "not_found"})

            {:error, %Ecto.Changeset{} = cs} ->
              conn |> put_status(422) |> json(%{error: "validation", details: errors(cs)})

            {:error, reason} ->
              conn |> put_status(422) |> json(%{error: inspect(reason)})
          end
        end)
    end
  end

  @doc """
  Auto-suggest the next employee_code (`TSH-NNN`) so the Mark-as-Joined
  dialog can pre-fill it. Read-only — does not mutate any state.

  GET /api/ats/employer/applicants/preview-employee-code
  """
  def preview_employee_code(conn, _params) do
    next = Payroll.AtsBridge.preview_next_employee_code()
    json(conn, %{data: %{employee_code: next}})
  end

  @doc """
  Remove an application from a job's pipeline. Soft-delete via
  status="withdrawn" so the historical record stays auditable.
  Hard-delete is too dangerous: cascades to ApplicationAnswer +
  potentially Payroll.AtsBridge.Link, and we lose the audit trail
  that this candidate was ever on this job.

  DELETE /api/ats/employer/applicants/:id
  """
  def delete(conn, %{"id" => id} = params) do
    user = Guardian.Plug.current_resource(conn)
    # ?mode=permanent → hard-delete (no trace in Previous applications).
    # Default stays the soft withdraw so accidental deletes are
    # recoverable. Divya 2026-06-10: multiple statuses of the same
    # candidate look messy after demo/test imports.
    permanent? = params["mode"] == "permanent"

    case Applications.get(id) do
      nil ->
        conn |> put_status(404) |> json(%{error: "not_found"})

      a ->
        guard(conn, a, fn ->
          if permanent? do
            case Applications.hard_delete(a) do
              {:ok, _} ->
                json(conn, %{data: %{id: a.id, deleted: true}})

              {:error, _} ->
                conn |> put_status(422) |> json(%{error: "could_not_delete"})
            end
          else
            case Applications.update_status(a, "withdrawn", user.id) do
              {:ok, _} -> json(conn, %{data: %{id: a.id, status: "withdrawn"}})

              {:error, cs} ->
                conn
                |> put_status(422)
                |> json(%{error: "validation", details: errors(cs)})
            end
          end
        end)
    end
  end

  defp current_company(conn) do
    user = Guardian.Plug.current_resource(conn)
    case Companies.get_employer_profile_for_user(user.id) do
      nil -> nil
      ep -> ep.company
    end
  end

  @doc """
  POST /api/ats/employer/applicants/bulk-whatsapp
  Body: %{"messages" => [%{"application_id" => id, "message" => text}, ...]}

  Bulk WhatsApp from the Pipeline multi-select. The frontend resolves
  the message text per candidate (stage template or custom with
  [NAME]/[JOB] substituted) and sends one item per selected row; we
  validate company ownership per application and fan out through
  Payroll.SMS.send (WhatsApp-first, SMS fallback — the same channel
  the finance-contact notifications use). Per-item failures don't
  abort the batch; the response carries a result per item so the UI
  can show exactly who got the message. Capped at 100 per request.
  Himanshu 2026-06-12.
  """
  def bulk_whatsapp(conn, %{"messages" => messages}) when is_list(messages) do
    case current_company(conn) do
      nil ->
        conn |> put_status(403) |> json(%{error: "no_employer_company"})

      %{id: cid} ->
        results =
          messages
          |> Enum.take(100)
          |> Enum.map(&bulk_send_one(cid, &1))

        sent = Enum.count(results, &(&1.status == "sent"))

        json(conn, %{
          data: %{results: results, sent: sent, failed: length(results) - sent}
        })
    end
  end

  def bulk_whatsapp(conn, _),
    do: conn |> put_status(400) |> json(%{error: "messages_required"})

  defp bulk_send_one(cid, %{"application_id" => id, "message" => msg}) when is_binary(msg) do
    msg = String.trim(msg)

    with {:msg, true} <- {:msg, msg != ""},
         {:app, %{} = a} <- {:app, Applications.get(id)},
         {:owner, true} <- {:owner, a.job && a.job.company_id == cid},
         phone = a.candidate && a.candidate.phone,
         {:phone, true} <- {:phone, real_phone?(phone)} do
      case Payroll.SMS.send(phone, msg) do
        ok when ok == :ok or (is_tuple(ok) and elem(ok, 0) == :ok) ->
          %{application_id: id, name: a.candidate.name, status: "sent"}

        err ->
          %{
            application_id: id,
            name: a.candidate && a.candidate.name,
            status: "failed",
            reason: "send failed: #{inspect(err)}"
          }
      end
    else
      {:msg, false} -> %{application_id: id, status: "failed", reason: "empty message"}
      {:app, nil} -> %{application_id: id, status: "failed", reason: "application not found"}
      {:owner, _} -> %{application_id: id, status: "failed", reason: "not your applicant"}
      {:phone, false} -> %{application_id: id, status: "failed", reason: "no real phone on profile"}
    end
  end

  defp bulk_send_one(_cid, _), do: %{application_id: nil, status: "failed", reason: "bad item"}

  # Synthesized import placeholders are "+910…" (real Indian mobiles
  # are +91 then 6-9) — never send to those.
  defp real_phone?(phone) when is_binary(phone),
    do: String.match?(phone, ~r/^\+91[6-9]\d{9}$/)

  defp real_phone?(_), do: false

  defp guard(conn, a, fun) do
    case current_company(conn) do
      %{id: cid} ->
        if a.job.company_id == cid, do: fun.(), else: conn |> put_status(403) |> json(%{error: "forbidden"})

      _ ->
        conn |> put_status(403) |> json(%{error: "forbidden"})
    end
  end

  defp errors(cs), do: Ecto.Changeset.traverse_errors(cs, fn {m, _} -> m end)
end
