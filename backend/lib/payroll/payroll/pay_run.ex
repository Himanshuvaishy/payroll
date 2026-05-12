defmodule Payroll.Payroll.PayRun do
  use Ecto.Schema
  import Ecto.Changeset

  schema "pay_runs" do
    field :period_start, :date
    field :period_end, :date
    field :status, :string, default: "draft"
    field :locked_at, :utc_datetime
    field :paid_at, :utc_datetime

    belongs_to :company, Payroll.Accounts.Company
    has_many :payslips, Payroll.Payroll.Payslip

    timestamps(type: :utc_datetime)
  end

  def changeset(run, attrs) do
    run
    |> cast(attrs, [:company_id, :period_start, :period_end, :status, :locked_at, :paid_at])
    |> validate_required([:company_id, :period_start, :period_end, :status])
    |> validate_inclusion(:status, ~w(draft locked paid cancelled))
  end
end
