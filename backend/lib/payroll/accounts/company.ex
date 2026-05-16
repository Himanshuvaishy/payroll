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
      :ops_late_after_time
    ])
    |> validate_required([:name])
    |> maybe_generate_slug()
    |> unique_constraint(:slug)
  end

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
