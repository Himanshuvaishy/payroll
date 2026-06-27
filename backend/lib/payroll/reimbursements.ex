defmodule Payroll.Reimbursements do
  @moduledoc """
  Employee expense reimbursement claims + the curated list of
  categories ("types") an admin maintains per company.

  Workflow:
    employee submits claim (status="pending") with receipts attached
      → admin approves   (status="approved", approved_at set)
      → admin marks paid (status="paid",     paid_at set)
    OR
      → admin rejects    (status="rejected", rejected_at + reject_reason set)
  """

  import Ecto.Query
  alias Payroll.{Repo, Scope}
  alias Payroll.HR.Employee
  alias Payroll.Reimbursements.{Attachment, Claim, FinanceContact, Type}

  @uploads_root System.get_env("UPLOADS_ROOT") || "/opt/payroll/uploads"
  @public_path_prefix "/uploads"
  @max_bytes 5 * 1024 * 1024
  @allowed_mimes ~w(image/jpeg image/png image/webp application/pdf)

  # ---------------------------------------------------------------------
  # Reimbursement Types (categories)
  # ---------------------------------------------------------------------

  def list_types(%Scope{} = scope, opts \\ []) do
    only_active? = Keyword.get(opts, :active_only, false)

    base =
      from(t in Type,
        where: t.company_id == ^Scope.company_id(scope),
        order_by: [asc: t.name]
      )

    query = if only_active?, do: from(t in base, where: t.active == true), else: base
    Repo.all(query)
  end

  def get_type(%Scope{} = scope, id) do
    Repo.get_by(Type, id: id, company_id: Scope.company_id(scope))
  end

  def create_type(%Scope{} = scope, attrs) do
    attrs = stringify(attrs) |> Map.put("company_id", Scope.company_id(scope))

    %Type{}
    |> Type.changeset(attrs)
    |> Repo.insert()
  end

  def update_type(%Scope{} = scope, id, attrs) do
    case get_type(scope, id) do
      nil ->
        {:error, :not_found}

      type ->
        type
        |> Type.changeset(Map.delete(stringify(attrs), "company_id"))
        |> Repo.update()
    end
  end

  def delete_type(%Scope{} = scope, id) do
    case get_type(scope, id) do
      nil -> {:error, :not_found}
      type -> Repo.delete(type)
    end
  end

  @doc """
  Idempotent: seeds the seven default categories used by the Razorpay-style
  reimbursement flow (Food, Fuel, Hotel & Accommodation, Medical, Other,
  Telephone, Travel). Skipped if any type already exists for the company.
  """
  def seed_default_types(company_id) when is_integer(company_id) do
    existing =
      from(t in Type, where: t.company_id == ^company_id, limit: 1)
      |> Repo.one()

    if is_nil(existing) do
      defaults = [
        {"food", "Food"},
        {"fuel", "Fuel"},
        {"hotel", "Hotel & Accommodation"},
        {"medical", "Medical"},
        {"other", "Other"},
        {"telephone", "Telephone"},
        {"travel", "Travel"}
      ]

      Enum.each(defaults, fn {code, name} ->
        %Type{}
        |> Type.changeset(%{
          "company_id" => company_id,
          "code" => code,
          "name" => name,
          "active" => true
        })
        |> Repo.insert()
      end)
    end

    :ok
  end

  # ---------------------------------------------------------------------
  # Finance Contacts (notified on approve)
  # ---------------------------------------------------------------------

  def list_finance_contacts(%Scope{} = scope, opts \\ []) do
    only_active? = Keyword.get(opts, :active_only, false)

    base =
      from(c in FinanceContact,
        where: c.company_id == ^Scope.company_id(scope),
        order_by: [asc: c.name]
      )

    query = if only_active?, do: from(c in base, where: c.active == true), else: base
    Repo.all(query)
  end

  def list_finance_contacts_for_company(company_id, opts \\ []) do
    only_active? = Keyword.get(opts, :active_only, false)

    base =
      from(c in FinanceContact,
        where: c.company_id == ^company_id,
        order_by: [asc: c.name]
      )

    query = if only_active?, do: from(c in base, where: c.active == true), else: base
    Repo.all(query)
  end

  def get_finance_contact(%Scope{} = scope, id) do
    Repo.get_by(FinanceContact, id: id, company_id: Scope.company_id(scope))
  end

  def create_finance_contact(%Scope{} = scope, attrs) do
    attrs = stringify(attrs) |> Map.put("company_id", Scope.company_id(scope))

    %FinanceContact{}
    |> FinanceContact.changeset(attrs)
    |> Repo.insert()
  end

  def update_finance_contact(%Scope{} = scope, id, attrs) do
    case get_finance_contact(scope, id) do
      nil ->
        {:error, :not_found}

      c ->
        c
        |> FinanceContact.changeset(Map.delete(stringify(attrs), "company_id"))
        |> Repo.update()
    end
  end

  def delete_finance_contact(%Scope{} = scope, id) do
    case get_finance_contact(scope, id) do
      nil -> {:error, :not_found}
      c -> Repo.delete(c)
    end
  end

  @doc """
  Stamp a claim with the time + phone list of finance contacts that
  were notified. Idempotent — overwrites any previous stamp so a
  re-approval (or future "resend" button) updates the audit trail.
  """
  def mark_shared_with_finance(%Claim{} = claim, phones) when is_list(phones) do
    now = DateTime.utc_now() |> DateTime.truncate(:second)

    claim
    |> Claim.changeset(%{
      "shared_with_finance_at" => now,
      "shared_with_finance_phones" => phones
    })
    |> Repo.update()
  end

  # ---------------------------------------------------------------------
  # Claims
  # ---------------------------------------------------------------------

  def list_claims(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]
    status = opts[:status]

    query =
      from(c in Claim,
        join: e in Employee,
        on: c.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        order_by: [desc: c.inserted_at],
        preload: [
          [employee: :user],
          :reimbursement_type,
          :attachments
        ]
      )

    query = if employee_id, do: from(c in query, where: c.employee_id == ^employee_id), else: query
    query = if status, do: from(c in query, where: c.status == ^status), else: query
    Repo.all(query)
  end

  def get_claim(%Scope{} = scope, id) do
    company_id = Scope.company_id(scope)

    from(c in Claim,
      join: e in Employee,
      on: c.employee_id == e.id,
      where: c.id == ^id and e.company_id == ^company_id,
      preload: [[employee: :user], :reimbursement_type, :attachments]
    )
    |> Repo.one()
  end

  @doc """
  Admin view: rollup per employee with count + total ₹ for every status
  bucket plus a grand total. The admin reimbursements page renders this
  as the master list; clicking an employee drills into their full claims
  via `list_claims(scope, employee_id: id)`.

  Ordered by pending count desc (most-urgent first), then most recent
  claim, so admin sees who they need to act on at the top.
  """
  def list_by_employee(%Scope{} = scope) do
    company_id = Scope.company_id(scope)

    from(c in Claim,
      join: e in Employee,
      on: c.employee_id == e.id,
      left_join: u in assoc(e, :user),
      where: e.company_id == ^company_id,
      group_by: [e.id, e.employee_code, u.name, u.email],
      select: %{
        employee_id: e.id,
        employee_code: e.employee_code,
        employee_name: u.name,
        employee_email: u.email,
        total_count: count(c.id),
        total_amount: coalesce(sum(c.amount), 0),
        pending_count: fragment("COUNT(*) FILTER (WHERE ? = 'pending')", c.status),
        pending_amount:
          fragment("COALESCE(SUM(?) FILTER (WHERE ? = 'pending'), 0)", c.amount, c.status),
        approved_count: fragment("COUNT(*) FILTER (WHERE ? = 'approved')", c.status),
        approved_amount:
          fragment("COALESCE(SUM(?) FILTER (WHERE ? = 'approved'), 0)", c.amount, c.status),
        paid_count: fragment("COUNT(*) FILTER (WHERE ? = 'paid')", c.status),
        paid_amount:
          fragment("COALESCE(SUM(?) FILTER (WHERE ? = 'paid'), 0)", c.amount, c.status),
        rejected_count: fragment("COUNT(*) FILTER (WHERE ? = 'rejected')", c.status),
        rejected_amount:
          fragment("COALESCE(SUM(?) FILTER (WHERE ? = 'rejected'), 0)", c.amount, c.status),
        last_claim_at: max(c.inserted_at)
      },
      order_by: [
        desc: fragment("COUNT(*) FILTER (WHERE ? = 'pending')", c.status),
        desc: max(c.inserted_at)
      ]
    )
    |> Repo.all()
  end

  @doc """
  Summary card data for the employee dashboard — 4 status buckets with
  count + total amount each. Filtered to the given employee_id if provided,
  otherwise covers the whole company.
  """
  def summary(%Scope{} = scope, opts \\ []) do
    employee_id = opts[:employee_id]

    base =
      from(c in Claim,
        join: e in Employee,
        on: c.employee_id == e.id,
        where: e.company_id == ^Scope.company_id(scope),
        group_by: c.status,
        select: {c.status, count(c.id), coalesce(sum(c.amount), 0)}
      )

    query = if employee_id, do: from(c in base, where: c.employee_id == ^employee_id), else: base

    blank = %{count: 0, amount: Decimal.new(0)}
    init = %{"pending" => blank, "approved" => blank, "paid" => blank, "rejected" => blank}

    Repo.all(query)
    |> Enum.reduce(init, fn {status, count, total}, acc ->
      Map.put(acc, status, %{count: count, amount: total})
    end)
  end

  def create_claim(%Scope{} = scope, attrs) do
    attrs = stringify(attrs)

    # Resolve reimbursement_type → category label for the legacy text
    # column so existing notification + dashboard code keeps working.
    attrs = resolve_category_from_type(scope, attrs)

    %Claim{}
    |> Claim.changeset(attrs)
    |> Repo.insert()
  end

  @doc """
  Owner-edit: the employee who FILED the claim can amend it while the
  status is still "pending". Once an admin approves / rejects / pays,
  the claim is frozen — editing returns {:error, :already_actioned}.

  Allowed attrs: amount, description, expense_date, reimbursement_type_id,
  details. Status / approver fields are never editable here.
  """
  def update_pending_claim(%Scope{} = scope, claim_id, employee_id, attrs) do
    case get_claim(scope, claim_id) do
      nil ->
        {:error, :not_found}

      %Claim{employee_id: owner_id} when owner_id != employee_id ->
        {:error, :forbidden}

      %Claim{status: status} when status != "pending" ->
        {:error, {:already_actioned, status}}

      %Claim{} = claim ->
        safe_attrs =
          attrs
          |> stringify()
          |> Map.take([
            "amount",
            "description",
            "expense_date",
            "reimbursement_type_id",
            "details",
            "category"
          ])
          # Keep category in sync if the type changed.
          |> then(&resolve_category_from_type(scope, &1))

        with {:ok, updated} <- claim |> Claim.changeset(safe_attrs) |> Repo.update() do
          {:ok, Repo.preload(updated, [[employee: :user], :reimbursement_type, :attachments])}
        end
    end
  end

  @doc """
  Admin correction of a claim — allows editing an already-approved claim
  (wrong amount / category) but NOT one that's already paid. Scope-bound via
  get_claim. Per Himanshu 2026-06-25.
  """
  def admin_update_claim(%Scope{} = scope, claim_id, attrs) do
    case get_claim(scope, claim_id) do
      nil ->
        {:error, :not_found}

      %Claim{status: "paid"} = claim ->
        {:error, {:already_paid, claim.status}}

      %Claim{} = claim ->
        safe_attrs =
          attrs
          |> stringify()
          |> Map.take([
            "amount",
            "description",
            "expense_date",
            "reimbursement_type_id",
            "details",
            "category"
          ])
          |> then(&resolve_category_from_type(scope, &1))

        with {:ok, updated} <- claim |> Claim.changeset(safe_attrs) |> Repo.update() do
          {:ok, Repo.preload(updated, [[employee: :user], :reimbursement_type, :attachments])}
        end
    end
  end

  defp resolve_category_from_type(scope, %{"reimbursement_type_id" => type_id} = attrs)
       when not is_nil(type_id) and type_id != "" do
    case get_type(scope, type_id) do
      %Type{name: name} -> Map.put_new(attrs, "category", name)
      _ -> attrs
    end
  end

  defp resolve_category_from_type(_scope, attrs), do: attrs

  @doc """
  Approve a pending claim. Records approver + approved_at.
  Returns `{:ok, claim}` (with preloads) or `{:error, reason}`.
  """
  def approve(%Scope{} = scope, claim_id, approver_employee_id) do
    transition(scope, claim_id, "approved",
      approver_id: approver_employee_id,
      timestamp_field: :approved_at,
      from_statuses: ["pending"]
    )
  end

  def reject(%Scope{} = scope, claim_id, approver_employee_id, reason) do
    transition(scope, claim_id, "rejected",
      approver_id: approver_employee_id,
      timestamp_field: :rejected_at,
      from_statuses: ["pending"],
      extra_attrs: %{"reject_reason" => reason || ""}
    )
  end

  def mark_paid(%Scope{} = scope, claim_id, approver_employee_id) do
    transition(scope, claim_id, "paid",
      approver_id: approver_employee_id,
      timestamp_field: :paid_at,
      from_statuses: ["approved"]
    )
  end

  defp transition(scope, claim_id, new_status, opts) do
    from_statuses = Keyword.fetch!(opts, :from_statuses)
    ts_field = Keyword.fetch!(opts, :timestamp_field)
    approver_id = Keyword.get(opts, :approver_id)
    extra_attrs = Keyword.get(opts, :extra_attrs, %{})

    case get_claim(scope, claim_id) do
      nil ->
        {:error, :not_found}

      %Claim{status: status} = claim ->
        if status in from_statuses do
          now = DateTime.utc_now() |> DateTime.truncate(:second)

          attrs =
            extra_attrs
            |> Map.put("status", new_status)
            |> Map.put("approver_id", approver_id)
            |> Map.put(Atom.to_string(ts_field), now)

          with {:ok, updated} <- claim |> Claim.changeset(attrs) |> Repo.update() do
            {:ok, Repo.preload(updated, [[employee: :user], :reimbursement_type, :attachments])}
          end
        else
          {:error, {:invalid_transition, status, new_status}}
        end
    end
  end

  # ---------------------------------------------------------------------
  # Attachments
  # ---------------------------------------------------------------------

  @doc """
  Save a single `Plug.Upload` as a claim receipt.
  Validates MIME type (image or PDF) and size (≤5 MB).
  """
  def save_attachment(%Scope{} = scope, %Claim{} = claim, %Plug.Upload{} = upload) do
    cond do
      to_string(upload.content_type) not in @allowed_mimes ->
        {:error, "only PDF or images (jpg/png/webp) accepted"}

      File.stat!(upload.path).size > @max_bytes ->
        {:error, "file too large (max 5 MB)"}

      true ->
        do_save_attachment(scope, claim, upload)
    end
  end

  def save_attachment(_, _, _), do: {:error, "file is required"}

  defp do_save_attachment(scope, claim, upload) do
    company_id = Scope.company_id(scope)
    ext = ext_for(upload.content_type, upload.filename)
    ts = DateTime.utc_now() |> DateTime.to_unix(:millisecond)
    rand = :crypto.strong_rand_bytes(6) |> Base.url_encode64(padding: false)
    rel = "reimbursements/#{company_id}/#{claim.id}/receipt-#{ts}-#{rand}.#{ext}"
    full = Path.join(@uploads_root, rel)
    File.mkdir_p!(Path.dirname(full))
    File.cp!(upload.path, full)
    size = File.stat!(full).size

    %Attachment{}
    |> Attachment.changeset(%{
      "claim_id" => claim.id,
      "title" => upload.filename || "receipt.#{ext}",
      "path" => "#{@public_path_prefix}/#{rel}",
      "mime" => upload.content_type,
      "size_bytes" => size
    })
    |> Repo.insert()
  end

  defp ext_for(mime, filename) do
    case mime do
      "image/jpeg" -> "jpg"
      "image/png" -> "png"
      "image/webp" -> "webp"
      "application/pdf" -> "pdf"
      _ ->
        Path.extname(to_string(filename))
        |> String.replace(".", "")
        |> case do
          "" -> "bin"
          e -> e
        end
    end
  end

  # ---------------------------------------------------------------------
  # Helpers
  # ---------------------------------------------------------------------

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end

  defp stringify(other), do: other
end
