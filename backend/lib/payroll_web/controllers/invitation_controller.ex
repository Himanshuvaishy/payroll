defmodule PayrollWeb.InvitationController do
  use PayrollWeb, :controller
  require Logger

  alias Payroll.{Accounts, Invitations, Scope}

  @web_base System.get_env("FRONTEND_URL") || "https://payroll.amigo.gg"

  # ---------- Admin actions (require auth) ----------

  def index(%{assigns: %{scope: scope}} = conn, _params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      json(conn, %{
        data: Enum.map(Invitations.list_for_company(scope), &render_inv/1)
      })
    end
  end

  def create(%{assigns: %{scope: scope}} = conn, params) do
    if not Scope.viewer?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
    else
      # HR can invite, but only as a plain "employee" — they must not be
      # able to mint admins/HR/managers and escalate. Owner/admin keep
      # full control of the invited role. Om 2026-06-24.
      params =
        if Scope.admin?(scope), do: params, else: Map.put(params, "role", "employee")

      case validate_invite_uniqueness(scope, params) do
        :ok ->
          case Invitations.create(scope, params) do
            {:ok, inv} ->
              url = "#{@web_base}/invite/#{inv.token}"
              {sms_result, email_result} = send_invitation(scope, inv, url)

              conn
              |> put_status(:created)
              |> json(%{
                data: render_inv(inv),
                invite_url: url,
                sms_sent: match?({:ok, _}, sms_result),
                email_sent: match?({:ok, _}, email_result)
              })

            {:error, cs} ->
              conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
          end

        {:error, field, msg} ->
          conn
          |> put_status(:unprocessable_entity)
          |> json(%{errors: %{field => [msg]}})
      end
    end
  end

  @doc """
  Bulk-create invitations from a parsed Excel/CSV upload.
  Body: %{ "rows" => [ %{ "phone"=>..., "name"=>..., "role"=>..., ... }, ... ] }
  Returns a per-row summary so the admin can see which were created /
  skipped (duplicate) / failed (validation).
  """
  def bulk(%{assigns: %{scope: scope}} = conn, %{"rows" => rows}) when is_list(rows) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      results =
        Enum.map(rows, fn row when is_map(row) ->
          phone = (row["phone"] || "") |> to_string() |> normalize_phone()

          cond do
            phone == "" ->
              %{ok: false, status: "failed", reason: "phone is required", row: row}

            true ->
              case validate_invite_uniqueness(scope, %{"phone" => phone}) do
                {:error, _f, _msg} ->
                  %{ok: false, status: "skipped", reason: "duplicate phone", row: row}

                :ok ->
                  attrs = Map.put(row, "phone", phone)

                  case Invitations.create(scope, attrs) do
                    {:ok, inv} ->
                      url = "#{@web_base}/invite/#{inv.token}"
                      _ = send_invitation(scope, inv, url)
                      %{ok: true, status: "created", invite_id: inv.id, row: row}

                    {:error, cs} ->
                      %{
                        ok: false,
                        status: "failed",
                        reason: format_errors(cs),
                        row: row
                      }
                  end
              end
          end
        end)

      created = Enum.count(results, &(&1.status == "created"))
      skipped = Enum.count(results, &(&1.status == "skipped"))
      failed = Enum.count(results, &(&1.status == "failed"))

      json(conn, %{
        total: length(results),
        created: created,
        skipped: skipped,
        failed: failed,
        results: results
      })
    end
  end

  def bulk(conn, _),
    do: conn |> put_status(:bad_request) |> json(%{error: "rows (list) required"})

  defp normalize_phone(raw) do
    cleaned =
      raw
      |> to_string()
      |> String.replace(~r/[\s\-()]/, "")
      |> String.trim()

    cond do
      cleaned == "" -> ""
      String.starts_with?(cleaned, "+") -> cleaned
      Regex.match?(~r/^[6-9]\d{9}$/, cleaned) -> "+91" <> cleaned
      Regex.match?(~r/^91[6-9]\d{9}$/, cleaned) -> "+" <> cleaned
      Regex.match?(~r/^0[6-9]\d{9}$/, cleaned) -> "+91" <> String.slice(cleaned, 1, 10)
      true -> cleaned
    end
  end

  defp format_errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
    |> Enum.map_join(", ", fn {field, msgs} -> "#{field}: #{Enum.join(msgs, ", ")}" end)
  end

  # Multi-org-friendly invite gate. Previously this rejected any phone /
  # email that matched an existing user anywhere in the system — which
  # blocked the standard SaaS pattern of inviting a user who already
  # works at a different company. The DB + business logic actually
  # support multi-org (memberships table allows one user across many
  # companies, Invitations.accept/2 reuses an existing user record by
  # design). So we only block when the duplicate is at THIS company:
  #
  #   - already a (live) member of this company  → reject
  #   - already has a pending invite at this company → reject
  #   - same phone/email exists elsewhere in the system → ALLOW.
  #     Accept flow attaches a second membership to that same user.
  #
  # Pending-invite check is also scoped per company so Owner A's open
  # invite to phone X doesn't block Owner B from inviting phone X to
  # her company. The invitee just receives two invite SMS messages and
  # can accept whichever they want.
  defp validate_invite_uniqueness(scope, params) do
    company_id = Scope.company_id(scope)

    phone =
      (params["phone"] || "")
      |> to_string()
      |> String.replace(~r/[\s\-()]/, "")
      |> String.trim()

    email =
      (params["email"] || "")
      |> to_string()
      |> String.trim()
      |> String.downcase()

    cond do
      phone == "" and email == "" ->
        {:error, :phone, "either phone or email is required"}

      phone != "" and user_in_company?(phone, :phone, company_id) ->
        {:error, :phone, "is already a member of this company"}

      email != "" and user_in_company?(email, :email, company_id) ->
        {:error, :email, "is already a member of this company"}

      phone != "" and pending_invitation_with_phone_in_company?(phone, company_id) ->
        {:error, :phone, "already has a pending invite to this company — revoke that one first"}

      email != "" and pending_invitation_with_email_in_company?(email, company_id) ->
        {:error, :email, "already has a pending invite to this company — revoke that one first"}

      true ->
        :ok
    end
  end

  # True if `identifier` (phone or email) maps to an existing user who
  # already has a membership at `company_id`. Returns false if the user
  # exists but is in a DIFFERENT company — that's the multi-org case
  # we now want to allow.
  defp user_in_company?(identifier, kind, company_id) do
    user =
      case kind do
        :phone -> Accounts.get_user_by_phone(identifier)
        :email -> Accounts.get_user_by_email(identifier)
      end

    case user do
      nil -> false
      %{id: user_id} -> Accounts.get_membership(company_id, user_id) != nil
    end
  end

  defp pending_invitation_with_phone_in_company?(phone, company_id) do
    import Ecto.Query

    Payroll.Repo.exists?(
      from(i in Payroll.Invitations.Invitation,
        where:
          i.phone == ^phone and
            i.company_id == ^company_id and
            is_nil(i.accepted_at)
      )
    )
  end

  defp pending_invitation_with_email_in_company?(email, company_id) do
    import Ecto.Query

    Payroll.Repo.exists?(
      from(i in Payroll.Invitations.Invitation,
        where:
          i.email == ^email and
            i.company_id == ^company_id and
            is_nil(i.accepted_at)
      )
    )
  end

  def revoke(%{assigns: %{scope: scope}} = conn, %{"id" => id}) do
    if not Scope.admin?(scope) do
      conn |> put_status(:forbidden) |> json(%{error: "admin_only"})
    else
      inv = Payroll.Repo.get!(Payroll.Invitations.Invitation, id)

      if inv.company_id != Scope.company_id(scope) do
        conn |> put_status(:forbidden) |> json(%{error: "forbidden"})
      else
        Invitations.revoke(inv)
        json(conn, %{ok: true})
      end
    end
  end

  # ---------- Public actions (no auth) ----------

  def show(conn, %{"token" => token}) do
    case Invitations.get_by_token(token) do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "invitation_not_found"})

      inv ->
        cond do
          Payroll.Invitations.Invitation.accepted?(inv) ->
            conn |> put_status(:gone) |> json(%{error: "already_accepted"})

          Payroll.Invitations.Invitation.expired?(inv) ->
            conn |> put_status(:gone) |> json(%{error: "expired"})

          true ->
            # Tell the frontend whether the invitee already has a user
            # account (matching email OR phone) anywhere in the system.
            # When true, the accept page shows a "We found your existing
            # account — your current password still works; this just
            # adds another company to your profile" notice. The actual
            # accept handler already detects + reuses the existing user,
            # so any password the form posts gets ignored server-side.
            existing_user? =
              (inv.email && Accounts.get_user_by_email(inv.email) != nil) ||
                (inv.phone && Accounts.get_user_by_phone(inv.phone) != nil)

            json(conn, %{
              data: %{
                email: inv.email,
                phone: inv.phone,
                name: inv.name,
                role: inv.role,
                company: %{
                  id: inv.company.id,
                  name: inv.company.name,
                  slug: inv.company.slug
                },
                department: inv.department && %{name: inv.department.name},
                designation: inv.designation && %{title: inv.designation.title},
                expires_at: inv.expires_at,
                existing_user: existing_user? || false
              }
            })
        end
    end
  end

  def accept(conn, %{"token" => token, "password" => password}) do
    case Invitations.get_by_token(token) do
      nil ->
        conn |> put_status(:not_found) |> json(%{error: "invitation_not_found"})

      inv ->
        case Invitations.accept(inv, password) do
          {:ok, %{user: user, company: company, token: jwt, role: role}} ->
            json(conn, %{
              token: jwt,
              user: %{id: user.id, name: user.name, email: user.email},
              company: %{id: company.id, name: company.name, slug: company.slug},
              role: role
            })

          {:error, :already_accepted} ->
            conn
            |> put_status(:gone)
            |> json(%{error: "already_accepted"})

          {:error, :expired} ->
            conn |> put_status(:gone) |> json(%{error: "expired"})

          {:error, :password_too_short} ->
            conn
            |> put_status(:unprocessable_entity)
            |> json(%{error: "password_must_be_8+_chars"})

          {:error, cs} ->
            conn |> put_status(:unprocessable_entity) |> json(%{errors: errors(cs)})
        end
    end
  end

  # ---------- helpers ----------

  # Returns {sms_result, email_result} where each is {:ok, _} | {:error, _}
  # | :skipped. Skipped means the invite didn't have a channel for it.
  defp send_invitation(scope, inv, url) do
    inviter_name = (scope.user && scope.user.name) || "Your admin"
    company_name = (scope.company && scope.company.name) || "your company"
    invitee = inv.name || "there"

    sms_result = send_invitation_sms(inv, inviter_name, company_name, invitee, url)
    email_result = send_invitation_email(inv, inviter_name, company_name, invitee, url)

    {sms_result, email_result}
  end

  defp send_invitation_sms(%{phone: nil}, _, _, _, _), do: :skipped
  defp send_invitation_sms(%{phone: ""}, _, _, _, _), do: :skipped

  defp send_invitation_sms(inv, inviter_name, company_name, invitee, url) do
    body =
      "Hi #{invitee}, #{inviter_name} invited you to #{company_name} on Amigo's PayRoll. " <>
        "Set your password: #{url} (expires in 7 days)"

    case Payroll.SMS.send(inv.phone, body) do
      {:ok, _} = ok ->
        Logger.info("[Invitation] SMS sent to #{inv.phone} for invite #{inv.id}")
        ok

      {:error, reason} = err ->
        Logger.warning("[Invitation] SMS to #{inv.phone} failed: #{inspect(reason)}")
        err
    end
  end

  defp send_invitation_email(%{email: nil}, _, _, _, _), do: :skipped
  defp send_invitation_email(%{email: ""}, _, _, _, _), do: :skipped

  defp send_invitation_email(inv, inviter_name, company_name, invitee, url) do
    subject = "#{inviter_name} invited you to #{company_name}"

    html = """
    <!DOCTYPE html>
    <html><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
      <div style="max-width:540px;margin:0 auto;background:white;border-radius:16px;padding:32px;border:1px solid #e2e8f0;">
        <div style="margin-bottom:24px;">
          <div style="display:inline-flex;align-items:center;gap:8px;">
            <span style="display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:10px;background:#e0e7ff;color:#4f46e5;font-weight:800;font-size:18px;">&#8377;</span>
            <span style="font-weight:600;font-size:16px;color:#0f172a;">Amigo&apos;s PayRoll</span>
          </div>
        </div>
        <h1 style="font-size:22px;margin:0 0 12px 0;">You&apos;re invited to #{company_name}</h1>
        <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 16px 0;">
          Hi #{invitee}, <strong>#{inviter_name}</strong> invited you to join
          <strong>#{company_name}</strong> on Amigo&apos;s PayRoll — mark attendance,
          apply for leave, and access payslips in one place.
        </p>
        <div style="margin:24px 0;">
          <a href="#{url}" style="display:inline-block;padding:12px 24px;background:#6366f1;color:white;text-decoration:none;border-radius:10px;font-weight:600;font-size:14px;">
            Accept invitation
          </a>
        </div>
        <p style="font-size:12px;color:#64748b;margin:16px 0 0 0;">
          Or copy this link into your browser:<br>
          <a href="#{url}" style="color:#4f46e5;word-break:break-all;">#{url}</a>
        </p>
        <p style="font-size:11px;color:#94a3b8;margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;">
          This invitation expires in 7 days. If you weren&apos;t expecting this, you can safely ignore it.
        </p>
      </div>
    </body></html>
    """

    text = """
    Hi #{invitee},

    #{inviter_name} invited you to #{company_name} on Amigo's PayRoll.

    Accept the invitation: #{url}

    (Link expires in 7 days. If you weren't expecting this, ignore the email.)
    """

    to = if inv.name, do: {inv.name, inv.email}, else: inv.email

    case Payroll.Mailer.send(to: to, subject: subject, html: html, text: text) do
      {:ok, _} = ok ->
        Logger.info("[Invitation] email sent to #{inv.email} for invite #{inv.id}")
        ok

      {:error, reason} = err ->
        Logger.warning("[Invitation] email to #{inv.email} failed: #{inspect(reason)}")
        err
    end
  end

  defp render_inv(inv) do
    %{
      id: inv.id,
      email: inv.email,
      name: inv.name,
      role: inv.role,
      employee_code: inv.employee_code,
      expires_at: inv.expires_at,
      accepted_at: inv.accepted_at,
      created_at: inv.inserted_at
    }
  end

  defp errors(cs) do
    Ecto.Changeset.traverse_errors(cs, fn {msg, opts} ->
      Enum.reduce(opts, msg, fn {k, v}, acc -> String.replace(acc, "%{#{k}}", to_string(v)) end)
    end)
  end
end
