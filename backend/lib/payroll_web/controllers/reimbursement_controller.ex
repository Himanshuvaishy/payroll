defmodule PayrollWeb.ReimbursementController do
  use PayrollWeb, :controller

  alias Payroll.{HR, Notifications, Reimbursements, Repo, Scope}

  # ---------------------------------------------------------------------
  # Claims
  # ---------------------------------------------------------------------

  def index(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    # Admins see all claims by default; pass ?mine=true to scope to themselves.
    # Non-admins always see only their own.
    # Admins can also pass ?employee_id=N to drill into one employee's claims
    # (used by the by-employee rollup expand-inline UI).
    mine_only? = params["mine"] == "true" or not Scope.admin?(scope)

    opts =
      cond do
        mine_only? ->
          case HR.get_employee_for_user(scope, user.id) do
            nil -> [employee_id: -1]
            emp -> [employee_id: emp.id]
          end

        Scope.admin?(scope) and is_integer(parse_int(params["employee_id"])) ->
          [employee_id: parse_int(params["employee_id"])]

        true ->
          []
      end

    opts =
      case params["status"] do
        s when s in ["pending", "approved", "paid", "rejected"] -> Keyword.put(opts, :status, s)
        _ -> opts
      end

    json(conn, %{data: Enum.map(Reimbursements.list_claims(scope, opts), &render_claim/1)})
  end

  @doc """
  Admin-only rollup of reimbursements grouped by employee. Returns
  per-employee count + amount for each status bucket, ordered with
  most-pending at the top.
  """
  def by_employee(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      json(conn, %{data: Reimbursements.list_by_employee(scope)})
    end
  end

  @doc """
  4-card status summary for the dashboard at the top of the page. Admins
  see company-wide totals; employees see only their own (matches the
  Razorpay layout where each employee sees their own pending/approved
  /paid/rejected counts).
  """
  def summary(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    scope_mine? = params["mine"] == "true" or not Scope.admin?(scope)

    opts =
      if scope_mine? do
        case HR.get_employee_for_user(scope, user.id) do
          nil -> [employee_id: -1]
          emp -> [employee_id: emp.id]
        end
      else
        []
      end

    json(conn, %{data: Reimbursements.summary(scope, opts)})
  end

  def create(%{assigns: %{scope: scope, current_user: user}} = conn, params) do
    case HR.get_employee_for_user(scope, user.id) do
      nil ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "no_employee_record"})

      emp ->
        # Bill attachment is MANDATORY — Divya 2026-06-10. Frontend guards
        # this too but keep the server-side check so direct API calls
        # can't bypass it. Defense in depth.
        if attachment_count(params["attachments"]) == 0 do
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{
            error: "bill_required",
            message: "Please attach at least one bill / receipt for the expense."
          })
        else
          attrs =
            %{
              "employee_id" => emp.id,
              "reimbursement_type_id" => parse_int(params["reimbursement_type_id"]),
              "category" => params["category"],
              "amount" => params["amount"],
              "description" => params["description"],
              "expense_date" => params["expense_date"],
              "details" => parse_details(params["details"])
            }
            |> Enum.reject(fn {_k, v} -> is_nil(v) end)
            |> Map.new()

          case Reimbursements.create_claim(scope, attrs) do
            {:ok, c} ->
              saved_atts = save_uploads(scope, c, params["attachments"])

              full = Reimbursements.get_claim(scope, c.id) || Repo.preload(c, [employee: :user])
              spawn_notify_reimbursement(scope, full)

              conn
              |> put_status(:created)
              |> json(%{
                data: render_claim(full),
                attachment_errors: Enum.filter(saved_atts, &match?({:error, _}, &1)) |> Enum.map(fn {:error, e} -> e end)
              })

            {:error, cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
          end
        end
    end
  end

  @doc """
  PATCH /reimbursements/:id — owner edit. The employee who filed the
  claim can amend it while it's still pending. Once admin acts (approve
  / reject / pay) the claim is frozen — backend returns 422
  already_actioned and the UI hides the edit affordance.

  Admin status transitions go through the explicit POST /approve,
  /reject, /pay endpoints — never through PATCH.
  """
  def update(%{assigns: %{scope: scope, current_user: user}} = conn, %{"id" => id} = params) do
    attrs =
      %{
        "reimbursement_type_id" => parse_int(params["reimbursement_type_id"]),
        "category" => params["category"],
        "amount" => params["amount"],
        "description" => params["description"],
        "expense_date" => params["expense_date"],
        "details" => parse_details(params["details"])
      }
      # Strip nils so we don't blank out fields the client didn't send.
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    if Scope.admin?(scope) do
      # Admin can correct a claim even after it's approved (wrong amount /
      # category) — but not once it's been paid. Per Himanshu 2026-06-25.
      case Reimbursements.admin_update_claim(scope, id, attrs) do
        {:ok, claim} ->
          json(conn, %{data: render_claim(claim)})

        {:error, :not_found} ->
          conn |> put_status(:not_found) |> json(%{error: "not_found"})

        {:error, {:already_paid, _}} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{error: "already_paid", message: "Paid claims can't be edited."})

        {:error, cs} ->
          conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    else
      case HR.get_employee_for_user(scope, user.id) do
        nil ->
          conn |> put_status(:unprocessable_entity) |> json(%{error: "no_employee_record"})

        emp ->
          case Reimbursements.update_pending_claim(scope, id, emp.id, attrs) do
            {:ok, claim} ->
              json(conn, %{data: render_claim(claim)})

            {:error, :not_found} ->
              conn |> put_status(:not_found) |> json(%{error: "not_found"})

            {:error, :forbidden} ->
              conn |> put_status(:forbidden) |> json(%{error: "not_your_claim"})

            {:error, {:already_actioned, status}} ->
              conn
              |> put_status(:unprocessable_entity)
              |> json(%{error: "already_actioned", status: status})

            {:error, cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
          end
      end
    end
  end

  def approve(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    # Admin can override the bill requirement with ?force=true (e.g. an
    # internal expense whose receipt comes later). Per Himanshu 2026-06-25.
    force? = params["force"] in [true, "true", "1"]

    cond do
      not Scope.admin?(scope) ->
        conn |> put_status(:forbidden) |> json(%{error: "admin_only"})

      not force? and not claim_has_attachment?(scope, id) ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "bill_required",
          message: "Cannot approve: the employee has not uploaded a bill / receipt."
        })

      true ->
        do_transition(conn, scope, id, "approved", %{})
    end
  end

  def reject(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      do_transition(conn, scope, id, "rejected", %{reason: params["reason"]})
    end
  end

  def pay(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    cond do
      not Scope.admin?(scope) ->
        conn |> put_status(:forbidden) |> json(%{error: "admin_only"})

      not claim_has_attachment?(scope, id) ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{
          error: "bill_required",
          message: "Cannot mark paid: the employee has not uploaded a bill / receipt."
        })

      true ->
        do_transition(conn, scope, id, "paid", %{})
    end
  end

  # True iff the claim has at least one attachment row. Returns false on
  # not-found so the downstream do_transition returns the canonical 404.
  defp claim_has_attachment?(scope, id) do
    case Reimbursements.get_claim(scope, id) do
      nil -> true
      %{attachments: atts} when is_list(atts) -> atts != []
      _ -> false
    end
  end

  defp do_transition(conn, scope, id, status, opts) do
    %{current_user: user} = conn.assigns
    approver = HR.get_employee_for_user(scope, user.id)
    approver_id = approver && approver.id

    result =
      case status do
        "approved" -> Reimbursements.approve(scope, id, approver_id)
        "rejected" -> Reimbursements.reject(scope, id, approver_id, opts[:reason])
        "paid" -> Reimbursements.mark_paid(scope, id, approver_id)
        _ -> {:error, :invalid_status}
      end

    case result do
      {:ok, claim} ->
        spawn_notify_status_change(scope, claim, opts[:reason])

        # On approve, ALSO fan out a WhatsApp/SMS to every active finance
        # contact so they can pay externally and confirm back to the owner.
        if claim.status == "approved" do
          spawn_notify_finance(scope, claim)
        end

        json(conn, %{data: render_claim(claim)})

      {:error, :not_found} ->
        conn |> put_status(:not_found) |> json(%{error: "not_found"})

      {:error, {:invalid_transition, from, to}} ->
        conn
        |> put_status(:unprocessable_entity)
        |> json(%{error: "invalid_transition", from: from, to: to})

      {:error, _} ->
        conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_update"})
    end
  end

  # ---------------------------------------------------------------------
  # Reimbursement Types
  # ---------------------------------------------------------------------

  def list_types(%{assigns: %{scope: scope}} = conn, params) do
    opts = if params["active_only"] == "true", do: [active_only: true], else: []
    types = Reimbursements.list_types(scope, opts)
    json(conn, %{data: Enum.map(types, &render_type/1)})
  end

  def create_type(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.create_type(scope, params) do
        {:ok, t} -> conn |> put_status(:created) |> json(%{data: render_type(t)})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update_type(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.update_type(scope, id, Map.drop(params, ["id"])) do
        {:ok, t} -> json(conn, %{data: render_type(t)})
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete_type(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.delete_type(scope, id) do
        {:ok, _} -> send_resp(conn, 204, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end
  end

  # ---------------------------------------------------------------------
  # Finance Contacts (notified on approve)
  # ---------------------------------------------------------------------

  def list_finance_contacts(%{assigns: %{scope: scope}} = conn, params) do
    # Finance phone numbers are PII — block non-admin employees even
    # though the frontend already guards this. Defense in depth.
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      opts = if params["active_only"] == "true", do: [active_only: true], else: []
      contacts = Reimbursements.list_finance_contacts(scope, opts)
      json(conn, %{data: Enum.map(contacts, &render_finance_contact/1)})
    end
  end

  def create_finance_contact(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.create_finance_contact(scope, params) do
        {:ok, c} -> conn |> put_status(:created) |> json(%{data: render_finance_contact(c)})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def update_finance_contact(%{assigns: %{scope: scope}} = conn, %{"id" => id} = params) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.update_finance_contact(scope, id, Map.drop(params, ["id"])) do
        {:ok, c} -> json(conn, %{data: render_finance_contact(c)})
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, cs} -> conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
      end
    end
  end

  def delete_finance_contact(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      case Reimbursements.delete_finance_contact(scope, id) do
        {:ok, _} -> send_resp(conn, 204, "")
        {:error, :not_found} -> conn |> put_status(:not_found) |> json(%{error: "not_found"})
        {:error, _} -> conn |> put_status(:unprocessable_entity) |> json(%{error: "could_not_delete"})
      end
    end
  end

  defp render_finance_contact(%Payroll.Reimbursements.FinanceContact{} = c) do
    %{id: c.id, name: c.name, phone: c.phone, active: c.active}
  end

  # ---------------------------------------------------------------------
  # Render helpers
  # ---------------------------------------------------------------------

  defp render_claim(c) do
    %{
      id: c.id,
      category: c.category,
      reimbursement_type:
        case Map.get(c, :reimbursement_type) do
          %Payroll.Reimbursements.Type{} = t -> render_type(t)
          _ -> nil
        end,
      reimbursement_type_id: c.reimbursement_type_id,
      amount: c.amount,
      status: c.status,
      description: c.description,
      expense_date: c.expense_date,
      approved_at: c.approved_at,
      rejected_at: c.rejected_at,
      paid_at: c.paid_at,
      reject_reason: c.reject_reason,
      details: c.details || %{},
      shared_with_finance_at: c.shared_with_finance_at,
      shared_with_finance_phones: c.shared_with_finance_phones || [],
      attachments: render_attachments(Map.get(c, :attachments)),
      employee: render_employee(c.employee),
      inserted_at: c.inserted_at
    }
  end

  defp render_attachments(atts) when is_list(atts) do
    Enum.map(atts, fn a ->
      %{id: a.id, title: a.title, path: a.path, mime: a.mime, size_bytes: a.size_bytes}
    end)
  end

  defp render_attachments(_), do: []

  defp render_type(%Payroll.Reimbursements.Type{} = t) do
    %{id: t.id, name: t.name, code: t.code, active: t.active}
  end

  defp render_type(_), do: nil

  defp render_employee(%{id: _} = e) do
    %{
      id: e.id,
      employee_code: e.employee_code,
      name:
        case e.user do
          %{name: n} -> n
          _ -> nil
        end,
      email:
        case e.user do
          %{email: m} -> m
          _ -> nil
        end
    }
  end

  defp render_employee(_), do: nil

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end

  defp parse_int(nil), do: nil
  defp parse_int(""), do: nil
  defp parse_int(n) when is_integer(n), do: n
  defp parse_int(s) when is_binary(s) do
    case Integer.parse(s) do
      {n, _} -> n
      _ -> nil
    end
  end

  # `details` arrives as either a parsed map (preferred — frontend sends
  # it as JSON-stringified inside multipart/form-data) or already-decoded
  # Phoenix params. Strip empty strings so they don't pollute the JSON.
  defp parse_details(nil), do: %{}
  defp parse_details(""), do: %{}

  defp parse_details(s) when is_binary(s) do
    case Jason.decode(s) do
      {:ok, %{} = m} -> clean_details(m)
      _ -> %{}
    end
  end

  defp parse_details(%{} = m), do: clean_details(m)
  defp parse_details(_), do: %{}

  defp clean_details(m) do
    m
    |> Enum.reject(fn {_, v} -> is_nil(v) or v == "" end)
    |> Map.new()
  end

  # ---------------------------------------------------------------------
  # Attachments (multipart) and notifications
  # ---------------------------------------------------------------------

  # Count the actual file attachments in the params, regardless of which
  # multipart shape Phoenix decoded them into (single Plug.Upload, list, or
  # indexed map). 0 = no bill attached → reject the claim.
  defp attachment_count(nil), do: 0
  defp attachment_count(%Plug.Upload{}), do: 1
  defp attachment_count(list) when is_list(list), do: Enum.count(list, &match?(%Plug.Upload{}, &1))

  defp attachment_count(%{} = m) do
    m
    |> Map.values()
    |> Enum.count(&match?(%Plug.Upload{}, &1))
  end

  defp attachment_count(_), do: 0

  defp save_uploads(_scope, _claim, nil), do: []

  defp save_uploads(scope, claim, %Plug.Upload{} = single) do
    [Reimbursements.save_attachment(scope, claim, single)]
  end

  defp save_uploads(scope, claim, uploads) when is_list(uploads) do
    Enum.map(uploads, fn u -> Reimbursements.save_attachment(scope, claim, u) end)
  end

  defp save_uploads(scope, claim, %{} = uploads) do
    # Phoenix may parse `attachments[]` as a map keyed by index when the
    # client sends them under the same field name. Normalize to a list.
    uploads
    |> Map.values()
    |> Enum.map(fn u -> Reimbursements.save_attachment(scope, claim, u) end)
  end

  defp save_uploads(_scope, _claim, _other), do: []

  defp spawn_notify_reimbursement(scope, claim) do
    company_id = Scope.company_id(scope)
    employee_name = claim.employee && claim.employee.user && claim.employee.user.name

    Task.start(fn ->
      try do
        Notifications.reimbursement_submitted(company_id, %{
          claim_id: claim.id,
          employee_id: claim.employee_id,
          employee_name: employee_name,
          employee_code: claim.employee && claim.employee.employee_code,
          category: claim.category,
          amount: claim.amount,
          description: claim.description
        })
      rescue
        e ->
          require Logger
          Logger.error("[Reimbursement notify] #{Exception.message(e)}")
      end
    end)
  end

  defp spawn_notify_finance(scope, claim) do
    company_id = Scope.company_id(scope)

    Task.start(fn ->
      try do
        phones = Notifications.notify_finance_of_approved_claim(company_id, claim)

        if phones != [] do
          _ = Reimbursements.mark_shared_with_finance(claim, phones)
        end
      rescue
        e ->
          require Logger
          Logger.error("[Finance notify] #{Exception.message(e)}")
      end
    end)
  end

  defp spawn_notify_status_change(scope, claim, reason) do
    company_id = Scope.company_id(scope)
    employee_user_id = claim.employee && claim.employee.user && claim.employee.user.id

    Task.start(fn ->
      try do
        Notifications.reimbursement_status_changed(employee_user_id, company_id, claim.status, %{
          claim_id: claim.id,
          category: claim.category,
          amount: claim.amount,
          expense_date: claim.expense_date,
          reject_reason: reason || claim.reject_reason
        })
      rescue
        e ->
          require Logger
          Logger.error("[Reimbursement status notify] #{Exception.message(e)}")
      end
    end)
  end
end
