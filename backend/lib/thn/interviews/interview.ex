defmodule Thn.Interviews.Interview do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Applications.Application

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @modes ~w(in_person video phone walk_in)
  # `rescheduled` added 2026-06-09 — the frontend reschedule modal
  # defaults to this state so admins can distinguish a fresh slot
  # from a moved one in the list view. Without it the changeset
  # rejected the PUT with a generic "validation" error and the row
  # silently failed to save (Om was stuck on Shubham's reschedule).
  @statuses ~w(scheduled rescheduled completed no_show cancelled)

  schema "thn_interviews" do
    field :scheduled_at, :utc_datetime
    field :duration_min, :integer, default: 30
    field :mode, :string
    field :location, :string
    field :notes, :string
    field :status, :string, default: "scheduled"

    belongs_to :application, Application
    belongs_to :created_by, User, foreign_key: :created_by_user_id

    timestamps(type: :utc_datetime)
  end

  def changeset(iv, attrs) do
    iv
    |> cast(attrs, [
      :application_id,
      :scheduled_at,
      :duration_min,
      :mode,
      :location,
      :notes,
      :status,
      :created_by_user_id
    ])
    |> validate_required([:application_id, :scheduled_at, :mode])
    |> validate_inclusion(:mode, @modes)
    |> validate_inclusion(:status, @statuses)
    |> validate_number(:duration_min, greater_than: 0, less_than_or_equal_to: 600)
    |> validate_future_scheduled_at()
  end

  # Don't let anyone schedule an interview for yesterday. Allow a 5-minute
  # clock-skew buffer so a user clicking "save" right at the scheduled time
  # doesn't fail. Only enforced on insert (new records) — editing a past
  # interview to mark it `completed` / `no_show` must still work.
  defp validate_future_scheduled_at(%{data: %{id: nil}} = changeset) do
    case fetch_change(changeset, :scheduled_at) do
      {:ok, %DateTime{} = dt} ->
        cutoff = DateTime.utc_now() |> DateTime.add(-5 * 60, :second)
        if DateTime.compare(dt, cutoff) == :lt do
          add_error(changeset, :scheduled_at, "must be in the future")
        else
          changeset
        end
      _ ->
        changeset
    end
  end
  defp validate_future_scheduled_at(changeset), do: changeset

  def modes, do: @modes
  def statuses, do: @statuses
end
