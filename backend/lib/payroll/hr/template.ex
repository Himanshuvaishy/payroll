defmodule Payroll.HR.Template do
  @moduledoc """
  HR message template stored per company. Body is freeform text with
  `{{merge.field}}` placeholders; resolution happens at preview/send
  time, not at save time, so admins can iterate on the body without
  worrying about valid fields.

  See Payroll.HR.Templates context for CRUD + merge rendering. Seeded
  from Om's HR_Templates.pdf on first migration.
  """

  use Ecto.Schema
  import Ecto.Changeset

  @categories ~w(joining trial exit outreach candidate verification other)
  @channels ~w(whatsapp sms email any)

  schema "hr_templates" do
    field :code, :string
    field :title, :string
    field :category, :string
    field :body, :string
    field :channel, :string, default: "any"
    field :active, :boolean, default: true

    belongs_to :company, Payroll.Accounts.Company
    timestamps()
  end

  def categories, do: @categories
  def channels, do: @channels

  def changeset(template, attrs) do
    template
    |> cast(attrs, [:company_id, :code, :title, :category, :body, :channel, :active])
    |> validate_required([:company_id, :code, :title, :category, :body])
    |> validate_inclusion(:category, @categories,
      message: "must be one of: #{Enum.join(@categories, ", ")}"
    )
    |> validate_inclusion(:channel, @channels,
      message: "must be one of: #{Enum.join(@channels, ", ")}"
    )
    |> validate_length(:title, min: 1, max: 120)
    |> validate_length(:body, min: 1)
    |> validate_format(:code, ~r/^[a-z0-9_]+$/,
      message: "lowercase letters / numbers / underscores only"
    )
    |> validate_length(:code, min: 2, max: 60)
    |> unique_constraint([:company_id, :code],
      message: "a template with this code already exists for this company"
    )
  end
end
