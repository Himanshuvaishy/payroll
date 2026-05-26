defmodule Payroll.Scope do
  @moduledoc """
  Carries the authenticated user, their active company, and role through
  the request lifecycle. Every business query in HR/Payroll/etc. is filtered
  by `scope.company_id` to enforce multi-tenant isolation.
  """

  alias Payroll.Accounts.{Company, Membership, User}

  @enforce_keys [:user, :company, :role]
  defstruct [:user, :company, :role, :membership]

  @type t :: %__MODULE__{
          user: User.t() | nil,
          company: Company.t() | nil,
          role: String.t() | nil,
          membership: Membership.t() | nil
        }

  def for(%User{} = user, %Company{} = company, %Membership{} = membership) do
    %__MODULE__{
      user: user,
      company: company,
      role: membership.role,
      membership: membership
    }
  end

  def admin?(%__MODULE__{role: role}), do: role in ["owner", "admin"]
  def admin?(_), do: false

  def owner?(%__MODULE__{role: "owner"}), do: true
  def owner?(_), do: false

  @doc """
  "Can view team-wide data" — owner, admin, OR hr. Added 2026-05-26
  because the manager asked for Om (hr) to see daily attendance +
  the late-coming report. HR is strictly read-only: every WRITE
  endpoint still gates on admin?/owner? — only the read-side
  attendance/report/employee-listing endpoints loosen to viewer?.
  """
  def viewer?(%__MODULE__{role: role}), do: role in ["owner", "admin", "hr"]
  def viewer?(_), do: false

  def company_id(%__MODULE__{company: %Company{id: id}}), do: id
  def company_id(_), do: nil

  def user_id(%__MODULE__{user: %User{id: id}}), do: id
  def user_id(_), do: nil
end
