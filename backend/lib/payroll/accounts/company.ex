defmodule Payroll.Accounts.Company do
  use Ecto.Schema
  import Ecto.Changeset

  schema "companies" do
    field :name, :string
    field :slug, :string
    field :pan, :string
    field :gstin, :string
    field :country, :string, default: "IN"
    field :currency, :string, default: "INR"
    field :active, :boolean, default: true
    field :work_start_time, :string, default: "09:30"
    field :late_after_time, :string, default: "10:00"
    field :morning_start_time, :string, default: "07:00"
    field :morning_late_after_time, :string, default: "07:15"
    field :evening_start_time, :string, default: "14:00"
    field :evening_late_after_time, :string, default: "14:15"
    # Tech & Ops teams used to share the morning cutoff — now they have
    # their own. Default grace is 15 minutes (09:00 → 09:15) to match
    # the kitchen window; admin can widen it per company via Company
    # Settings if their team needs more leeway.
    field :tech_start_time, :string, default: "09:00"
    field :tech_late_after_time, :string, default: "09:15"
    field :ops_start_time, :string, default: "09:00"
    field :ops_late_after_time, :string, default: "09:15"

    # Weekly off days as ISO weekdays (1=Mon … 7=Sun). Default [7]
    # matches the previous hardcoded Sunday-only behaviour. Multi-
    # tenant friendly: each company picks its own week structure
    # via the /admin/holidays settings card.
    field :weekly_off_days, {:array, :integer}, default: [7]

    has_many :memberships, Payroll.Accounts.Membership
    has_many :employees, Payroll.HR.Employee
    has_many :departments, Payroll.HR.Department

    timestamps(type: :utc_datetime)
  end

  def changeset(company, attrs) do
    company
    |> cast(attrs, [
      :name,
      :slug,
      :pan,
      :gstin,
      :country,
      :currency,
      :active,
      :work_start_time,
      :late_after_time,
      :morning_start_time,
      :morning_late_after_time,
      :evening_start_time,
      :evening_late_after_time,
      :tech_start_time,
      :tech_late_after_time,
      :ops_start_time,
      :ops_late_after_time,
      :weekly_off_days
    ])
    |> validate_required([:name])
    |> validate_weekly_off_days()
    |> maybe_generate_slug()
    |> unique_constraint(:slug)
  end

  # ISO weekdays must be 1..7. Reject empty list — at least one day
  # off is required (a 7-day work week with no off day breaks the
  # auto-mark-absent + snapshot cron assumptions).
  defp validate_weekly_off_days(changeset) do
    case get_field(changeset, :weekly_off_days) do
      nil ->
        changeset

      [] ->
        add_error(changeset, :weekly_off_days, "must include at least one day")

      days when is_list(days) ->
        if Enum.all?(days, &(is_integer(&1) and &1 >= 1 and &1 <= 7)) do
          # De-dupe + sort for tidy storage; doesn't matter semantically
          put_change(changeset, :weekly_off_days, days |> Enum.uniq() |> Enum.sort())
        else
          add_error(
            changeset,
            :weekly_off_days,
            "must be ISO weekdays (1=Mon, 7=Sun)"
          )
        end

      _ ->
        add_error(changeset, :weekly_off_days, "must be a list of integers")
    end
  end

  @doc """
  Returns true iff `date` falls on a weekly-off day for this company.
  Defaults to Sunday-only when the company has no list configured
  (legacy rows before the migration ran).

  Use this anywhere working-day math is happening — the previous
  hardcoded `Date.day_of_week(d) != 7` checks have all been swapped
  to `not Company.weekly_off?(company, d)`.
  """
  def weekly_off?(%__MODULE__{weekly_off_days: days}, %Date{} = date) when is_list(days) and days != [] do
    Date.day_of_week(date) in days
  end

  def weekly_off?(_company, %Date{} = date) do
    # Fallback: any non-Company value (or empty/nil list) → keep
    # Sunday-only behaviour so the function never crashes a request.
    Date.day_of_week(date) == 7
  end

  @doc """
  Returns the company's weekly off days as a `MapSet` of ISO weekdays.
  Cheaper than `weekly_off?/2` when you need to check many dates in a
  hot loop (e.g. counting working days in a date range).
  """
  def weekly_off_set(%__MODULE__{weekly_off_days: days}) when is_list(days) and days != [] do
    MapSet.new(days)
  end

  def weekly_off_set(_), do: MapSet.new([7])

  defp maybe_generate_slug(changeset) do
    case {get_field(changeset, :slug), get_field(changeset, :name)} do
      {nil, name} when is_binary(name) ->
        slug =
          name
          |> String.downcase()
          |> String.replace(~r/[^a-z0-9]+/, "-")
          |> String.trim("-")

        put_change(changeset, :slug, slug)

      _ ->
        changeset
    end
  end
end
