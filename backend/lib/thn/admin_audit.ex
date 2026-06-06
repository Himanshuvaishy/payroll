defmodule Thn.AdminAudit do
  @moduledoc """
  Audit log for admin actions. Append-only. Every mutation made through an
  /api/admin/* endpoint should write a row here so the team can answer
  "who deleted that company?" and "what did the admin change yesterday?".

  Includes an `impersonating_user_id` so when an admin is acting AS another
  user (via the impersonation flow), both identities are recorded.
  """
  import Ecto.Query
  alias Payroll.Repo
  alias Thn.AdminAudit.AdminAction

  @doc """
  Record an admin action. `before` and `after` should be plain maps that
  Jason can encode (typically struct-to-map conversions, not Ecto schemas).
  """
  def log(admin_user_id, action, target_type, opts \\ []) do
    %AdminAction{}
    |> AdminAction.changeset(%{
      admin_user_id: admin_user_id,
      impersonating_user_id: opts[:impersonating_user_id],
      action: action,
      target_type: target_type,
      target_id: opts[:target_id] && to_string(opts[:target_id]),
      before: opts[:before],
      after: opts[:after],
      reason: opts[:reason],
      occurred_at: DateTime.utc_now() |> DateTime.truncate(:second)
    })
    |> Repo.insert()
  end

  def list(opts \\ []) do
    AdminAction
    |> maybe_filter(:admin_user_id, opts[:admin_user_id])
    |> maybe_filter(:target_type, opts[:target_type])
    |> maybe_filter(:target_id, opts[:target_id])
    |> maybe_filter(:action, opts[:action])
    |> maybe_after(opts[:from])
    |> maybe_before(opts[:to])
    |> order_by([a], desc: a.occurred_at)
    |> limit(^(opts[:limit] || 100))
    |> preload([:admin_user, :impersonating_user])
    |> Repo.all()
  end

  defp maybe_filter(q, _, nil), do: q
  defp maybe_filter(q, _, ""), do: q
  defp maybe_filter(q, field, value), do: where(q, [a], field(a, ^field) == ^value)

  defp maybe_after(q, nil), do: q
  defp maybe_after(q, dt), do: where(q, [a], a.occurred_at >= ^dt)
  defp maybe_before(q, nil), do: q
  defp maybe_before(q, dt), do: where(q, [a], a.occurred_at <= ^dt)
end
