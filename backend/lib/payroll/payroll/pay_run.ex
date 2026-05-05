defmodule Payroll.Payroll.PayRun do
  use Ecto.Schema
  import Ecto.Changeset

  schema "pay_runs" do
    field :period_start, :date
    field :period_end, :date
    field :status, :string
    field :locked_at, :utc_datetime
    field :paid_at, :utc_datetime
    field :company_id, :id

    timestamps(type: :utc_datetime)
  end

  @doc false
  def changeset(pay_run, attrs) do
    pay_run
    |> cast(attrs, [:period_start, :period_end, :status, :locked_at, :paid_at])
    |> validate_required([:period_start, :period_end, :status, :locked_at, :paid_at])
  end
end
