defmodule Thn.Jobs.Job do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Accounts.User
  alias Thn.Catalog.{City, Department}
  alias Thn.Companies.Company
  alias Thn.Jobs.ScreeningQuestion

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @role_types ~w(internship ojt full_time part_time freelance)
  @hiring_types ~w(internship ojt full_time part_time freelance)
  @statuses ~w(draft published closed expired)
  @salary_periods ~w(monthly stipend hourly annual)

  schema "thn_jobs" do
    field :title, :string
    field :slug, :string
    field :role_type, :string, default: "full_time"
    field :hiring_type, :string, default: "full_time"
    field :description, :string
    field :requirements, :string
    field :benefits, :string
    field :location_text, :string
    field :duration_label, :string
    field :shift_timing, :string
    field :weekly_off, :string
    field :salary_min, :integer
    field :salary_max, :integer
    field :salary_period, :string, default: "monthly"
    field :experience_min, :integer, default: 0
    field :experience_max, :integer
    field :openings, :integer, default: 1
    field :status, :string, default: "draft"
    field :published_at, :utc_datetime
    field :expires_at, :utc_datetime
    field :application_deadline, :date
    field :views_count, :integer, default: 0
    field :apply_started_count, :integer, default: 0
    field :attachments, :map, default: %{"items" => []}
    field :department_other, :string
    field :city_other, :string
    field :experience_text, :string
    belongs_to :company, Company
    belongs_to :posted_by, User, foreign_key: :posted_by_user_id
    belongs_to :department, Department
    belongs_to :city, City
    has_many :screening_questions, ScreeningQuestion, preload_order: [asc: :position]
    timestamps(type: :utc_datetime)
  end

  # Fields an authenticated employer can freely set on their own jobs.
  # Notably EXCLUDES :company_id, :posted_by_user_id, :views_count,
  # :apply_started_count — preventing mass-assignment attacks where the
  # caller submits {"company_id": "victim-co-uuid"} to transfer ownership
  # of a job they don't actually own, or self-inflates funnel counters.
  @employer_cast ~w(
    title slug role_type hiring_type description requirements benefits
    location_text duration_label shift_timing weekly_off
    salary_min salary_max salary_period
    experience_min experience_max experience_text
    openings status published_at expires_at application_deadline
    attachments department_other city_other
    department_id city_id
  )a

  # The internal/system cast that also lets us set the privileged fields.
  # Use this ONLY from controllers/contexts where we set those fields
  # ourselves (job creation, counter bumps via raw queries, admin tools).
  @system_cast @employer_cast ++ ~w(company_id posted_by_user_id views_count apply_started_count)a

  @doc "Public changeset used by employer-facing controllers. Mass-assignment safe."
  def changeset(job, attrs), do: cast_and_validate(job, attrs, @employer_cast)

  @doc "System changeset — only call from trusted code paths (create, admin tools)."
  def system_changeset(job, attrs), do: cast_and_validate(job, attrs, @system_cast)

  defp cast_and_validate(job, attrs, allowed) do
    job
    |> cast(attrs, allowed)
    |> validate_required([:title, :company_id])
    |> validate_inclusion(:role_type, @role_types)
    |> validate_inclusion(:hiring_type, @hiring_types)
    |> validate_inclusion(:status, @statuses)
    |> validate_inclusion(:salary_period, @salary_periods)
    |> sanitise_html(:description)
    |> sanitise_html(:requirements)
    |> sanitise_html(:benefits)
    |> sync_hiring_type_role_type()
    |> maybe_generate_slug()
    |> unique_constraint(:slug)
  end

  # Strip every HTML construct outside the WYSIWYG editor's allowlist.
  # Protects against XSS via the public job-detail page (which renders
  # these fields with dangerouslySetInnerHTML) — both from prompt-injected
  # JDs and from a malicious employer pasting <script> into the editor.
  defp sanitise_html(changeset, field) do
    case get_change(changeset, field) do
      nil -> changeset
      val when is_binary(val) -> put_change(changeset, field, HtmlSanitizeEx.basic_html(val))
      _ -> changeset
    end
  end

  # Keep role_type and hiring_type in sync: hiring_type wins if both present.
  defp sync_hiring_type_role_type(cs) do
    ht = get_field(cs, :hiring_type)
    rt = get_field(cs, :role_type)

    cond do
      ht && ht in @hiring_types -> put_change(cs, :role_type, ht)
      rt && rt in @hiring_types -> put_change(cs, :hiring_type, rt)
      true -> cs
    end
  end

  defp maybe_generate_slug(cs) do
    case {get_field(cs, :slug), get_field(cs, :title)} do
      {nil, title} when is_binary(title) ->
        suffix = :crypto.strong_rand_bytes(3) |> Base.url_encode64(padding: false)
        put_change(cs, :slug, Slug.slugify(title) <> "-" <> suffix)

      _ ->
        cs
    end
  end
end
