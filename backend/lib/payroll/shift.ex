defmodule Payroll.Shifts.Shift do
  @moduledoc """
  A company-scoped work shift. Defines the start, late-cutoff, and
  end times that drive late-arrival detection, the forgot-checkout
  reminder, and the auto-checkout cron.

  `code` is the stable identifier referenced by `employees.shift`.
  Renaming a shift via `name` is safe — `code` keeps the link to
  existing employee rows and payslip snapshots.
  """

  use Ecto.Schema
  import Ecto.Changeset

  schema "shifts" do
    field :code, :string
    field :name, :string
    field :emoji, :string
    field :start_time, :string
    field :late_after_time, :string
    field :end_time, :string
    field :sort_order, :integer, default: 0
    field :active, :boolean, default: true
    # NULL → regular recurring shift. Set → one-day "event shift",
    # valid ONLY on that calendar date. See migration
    # 20260528120000_add_event_date_to_shifts for the rationale.
    field :event_date, :date

    # When Payroll.EventSnapshotCron fired the auto-snapshot for this
    # event shift's check-in / check-out moments. NULL until fired.
    # Prevents the every-5-min cron from re-dispatching on subsequent
    # ticks. See migration 20260529120000.
    field :snapshot_check_in_fired_at, :utc_datetime
    field :snapshot_check_out_fired_at, :utc_datetime

    # Owner-chosen IST clock time at which the snapshot should fire
    # (HH:MM). NULL ⇒ fall back to start_time + 1h / end_time + 1h.
    # See migration 20260529130000.
    field :check_in_snapshot_at, :string
    field :check_out_snapshot_at, :string

    belongs_to :company, Payroll.Accounts.Company

    timestamps(type: :utc_datetime)
  end

  @required ~w(company_id code name start_time late_after_time end_time)a
  @optional ~w(emoji sort_order active event_date
               snapshot_check_in_fired_at snapshot_check_out_fired_at
               check_in_snapshot_at check_out_snapshot_at)a

  def changeset(shift, attrs) do
    shift
    |> cast(attrs, @required ++ @optional)
    |> validate_required(@required)
    |> validate_format(:code, ~r/^[a-z0-9_]+$/,
      message: "must be lowercase letters / digits / underscores only"
    )
    |> validate_format(:start_time, hhmm_regex(),
      message: "must be HH:MM (24-hour)"
    )
    |> validate_format(:late_after_time, hhmm_regex(),
      message: "must be HH:MM (24-hour)"
    )
    |> validate_format(:end_time, hhmm_regex(),
      message: "must be HH:MM (24-hour)"
    )
    |> validate_format(:check_in_snapshot_at, hhmm_regex(),
      message: "must be HH:MM (24-hour)"
    )
    |> validate_format(:check_out_snapshot_at, hhmm_regex(),
      message: "must be HH:MM (24-hour)"
    )
    |> validate_time_ordering()
    |> unique_constraint([:company_id, :code],
      name: :shifts_company_id_code_index,
      message: "another shift with this code already exists"
    )
  end

  defp hhmm_regex, do: ~r/^([01]?\d|2[0-3]):[0-5]\d$/

  # late_after_time and end_time must be at or after start_time. We
  # special-case end_time = "23:59" to also accept "00:00" of the
  # next day, since some shifts (Kitchen PM) wrap past midnight.
  # The 23:59 convention keeps everything in single-day HH:MM math.
  defp validate_time_ordering(changeset) do
    start = get_field(changeset, :start_time)
    late = get_field(changeset, :late_after_time)
    end_t = get_field(changeset, :end_time)

    s = minutes(start)
    l = minutes(late)
    e = minutes(end_t)

    changeset =
      if s && l && l < s do
        add_error(changeset, :late_after_time, "must be at or after start")
      else
        changeset
      end

    if s && e && e <= s do
      add_error(changeset, :end_time, "must be after start")
    else
      changeset
    end
  end

  defp minutes(nil), do: nil

  defp minutes(s) when is_binary(s) do
    case String.split(s, ":") do
      [h, m] ->
        with {hi, ""} <- Integer.parse(h),
             {mi, ""} <- Integer.parse(m) do
          hi * 60 + mi
        else
          _ -> nil
        end

      _ ->
        nil
    end
  end
end
