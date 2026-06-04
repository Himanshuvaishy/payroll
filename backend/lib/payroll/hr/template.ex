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

  # Built-in starter categories. Admins can add ANY string via the
  # template form ("+ New category"); this constant is just the
  # default set we seed UI dropdowns with on a brand-new tenant so
  # they don't see an empty picker. Relaxed 2026-06-04 — see
  # Templates.list_categories/1 which merges this with whatever
  # custom values the company has actually used.
  @categories ~w(joining trial exit outreach candidate verification other)
  @channels ~w(whatsapp sms email any)

  # Validation rule for ANY category value (built-in or custom):
  # lowercase letters / numbers / underscores / hyphens, 2–60 chars.
  # Matches the @categories shape so the existing list keeps
  # passing.
  @category_format ~r/^[a-z0-9_-]+$/

  schema "hr_templates" do
    field :code, :string
    field :title, :string
    # Top-level bucket: "kitchen_team" / "tech" / any custom team
    # admin creates. Empty string is invalid — every template must
    # belong to a team. Free-form text in the same lowercase-snake-
    # case shape as :category (validated identically below). Added
    # 2026-06-04 for the two-level Team → Sub-category hierarchy.
    field :team, :string, default: "kitchen_team"
    # Within-team sub-category: "joining" / "trial" / "exit" /
    # "outreach" / "candidate" / "verification" / "other" / or
    # admin-created custom value. Reused across teams (a Kitchen
    # Team template and a Tech template can both be category
    # "outreach").
    field :category, :string
    field :body, :string
    field :channel, :string, default: "any"
    field :active, :boolean, default: true

    # Optional file attachment (typically a PDF). One per template.
    # `attachment_path` is the public path under /uploads/...; the
    # rest are display metadata used by the admin UI. All nullable —
    # absence of attachment_path means "no file uploaded".
    # Storage rules + endpoint contract in
    # PayrollWeb.AdminTemplateController.upload_attachment.
    field :attachment_path, :string
    field :attachment_filename, :string
    field :attachment_mime, :string
    field :attachment_size_bytes, :integer

    # Manual sort position within the list page (per company). Lower
    # values render first. Defaults to 1,000,000 (bottom) for fresh
    # rows; the admin drags to whatever they want and we PATCH the
    # whole list via /admin/templates/reorder.
    field :sort_order, :integer, default: 1_000_000

    belongs_to :company, Payroll.Accounts.Company
    timestamps()
  end

  def categories, do: @categories
  def channels, do: @channels

  def changeset(template, attrs) do
    template
    |> cast(attrs, [
      :company_id,
      :code,
      :title,
      :team,
      :category,
      :body,
      :channel,
      :active,
      :attachment_path,
      :attachment_filename,
      :attachment_mime,
      :attachment_size_bytes,
      :sort_order
    ])
    |> validate_required([:company_id, :code, :title, :team, :category, :body])
    # Teams + categories are both open-ended (custom values allowed)
    # — just enforce the lowercase-snake-case shape so the URL/
    # filter chip stays safe. Built-in values still pass; the admin
    # can add their own ("announcement", "warning", etc.) via the
    # template form.
    |> validate_format(:team, @category_format,
      message: "lowercase letters / numbers / underscores / hyphens only"
    )
    |> validate_length(:team, min: 2, max: 60)
    |> validate_format(:category, @category_format,
      message: "lowercase letters / numbers / underscores / hyphens only"
    )
    |> validate_length(:category, min: 2, max: 60)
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
