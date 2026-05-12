defmodule Payroll.Invitations do
  @moduledoc """
  Email invitations for new employees. Admin creates an invitation;
  invitee receives an email with a link; clicking the link sets their
  password and creates their User + Membership + Employee in one go.
  """

  import Ecto.Query
  alias Payroll.Repo
  alias Payroll.{Accounts, HR, Scope}
  alias Payroll.Invitations.Invitation

  def list_for_company(%Scope{} = scope) do
    from(i in Invitation,
      where: i.company_id == ^Scope.company_id(scope),
      order_by: [desc: i.inserted_at],
      preload: [:invited_by, :department, :designation]
    )
    |> Repo.all()
  end

  def get_by_token(token) when is_binary(token) do
    Repo.get_by(Invitation, token: token)
    |> Repo.preload([:company, :department, :designation])
  end

  def create(%Scope{} = scope, attrs) when is_map(attrs) do
    attrs =
      attrs
      |> stringify()
      |> Map.put("company_id", Scope.company_id(scope))
      |> Map.put("invited_by_user_id", scope.user.id)

    Invitation.create_changeset(attrs) |> Repo.insert()
  end

  @doc """
  Takes a valid (un-accepted, un-expired) invitation and the password the
  invitee chose; creates User, Membership, Employee, and marks the invitation
  accepted. Returns `{:ok, %{user, company, token}}` on success.
  """
  def accept(%Invitation{} = invitation, password) when is_binary(password) do
    cond do
      Invitation.accepted?(invitation) ->
        {:error, :already_accepted}

      Invitation.expired?(invitation) ->
        {:error, :expired}

      byte_size(password) < 8 ->
        {:error, :password_too_short}

      true ->
        Repo.transaction(fn ->
          # Either find existing user with this email, or create new
          existing =
            (invitation.email && Accounts.get_user_by_email(invitation.email)) ||
              (invitation.phone && Accounts.get_user_by_phone(invitation.phone))

          user_result =
            case existing do
              nil ->
                Accounts.register_user(%{
                  "email" => invitation.email,
                  "name" => invitation.name || invitation.email || invitation.phone,
                  "phone" => invitation.phone,
                  "password" => password
                })

              user ->
                {:ok, user}
            end

          with {:ok, user} <- user_result,
               {:ok, _membership} <-
                 Accounts.add_membership(invitation.company_id, user.id, invitation.role),
               {:ok, _emp} <-
                 maybe_create_employee(invitation, user),
               {:ok, _updated_inv} <-
                 invitation
                 |> Invitation.accept_changeset(%{
                   accepted_at: DateTime.utc_now() |> DateTime.truncate(:second),
                   accepted_user_id: user.id
                 })
                 |> Repo.update() do
            company = Accounts.get_company!(invitation.company_id)
            token = Accounts.generate_user_token(user)
            %{user: user, company: company, token: token, role: invitation.role}
          else
            {:error, reason} -> Repo.rollback(reason)
          end
        end)
    end
  end

  defp maybe_create_employee(invitation, user) do
    # Skip auto-creating an employee if role is admin/hr (they manage payroll
    # but aren't necessarily on payroll). For employee/manager roles, build
    # an employee record so they show up in the directory.
    if invitation.role in ["employee", "manager"] do
      scope_company = Accounts.get_company!(invitation.company_id)
      # We need a Scope to call HR.create_employee; build a synthetic one.
      # Membership was just created above; load it for completeness.
      membership = Accounts.get_membership(invitation.company_id, user.id)
      scope = Scope.for(user, scope_company, membership)

      attrs = %{
        "user_id" => user.id,
        "employee_code" => invitation.employee_code || "EMP-#{user.id}",
        "date_of_joining" => invitation.date_of_joining || Date.utc_today(),
        "department_id" => invitation.department_id,
        "designation_id" => invitation.designation_id,
        "status" => "active"
      }

      HR.create_employee(scope, attrs)
    else
      {:ok, nil}
    end
  end

  def revoke(%Invitation{} = inv) do
    Repo.delete(inv)
  end

  defp stringify(map) when is_map(map) do
    Map.new(map, fn
      {k, v} when is_atom(k) -> {Atom.to_string(k), v}
      {k, v} -> {k, v}
    end)
  end
end
