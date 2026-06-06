defmodule Thn.Companies.Company do
  use Ecto.Schema
  import Ecto.Changeset

  alias Thn.Catalog.City
  alias Thn.Companies.{EmployerProfile, CompanyMember, WaTemplate}

  @primary_key {:id, :binary_id, autogenerate: true}
  @foreign_key_type :binary_id

  @types ~w(hotel resort restaurant chain cafe other)
  @statuses ~w(active suspended deleted)
  @approval_statuses ~w(pending approved rejected)

  schema "thn_companies" do
    field :name, :string
    field :slug, :string
    field :type, :string, default: "hotel"
    field :industry, :string
    field :state, :string
    field :city_text, :string
    field :logo_url, :string
    field :banner_url, :string
    field :description, :string
    field :website, :string
    field :address, :string
    field :size, :string
    field :contact_email, :string
    field :contact_phone, :string
    field :linkedin_url, :string
    field :instagram_url, :string
    field :google_maps_url, :string
    field :verified, :boolean, default: false
    field :status, :string, default: "active"
    field :approval_status, :string, default: "pending"
    belongs_to :city, City
    has_many :employer_profiles, EmployerProfile
    has_many :members, CompanyMember
    has_many :wa_templates, WaTemplate
    timestamps(type: :utc_datetime)
  end

  def changeset(company, attrs) do
    company
    |> cast(attrs, [
      :name,
      :slug,
      :type,
      :industry,
      :state,
      :city_text,
      :logo_url,
      :banner_url,
      :description,
      :website,
      :address,
      :size,
      :contact_email,
      :contact_phone,
      :linkedin_url,
      :instagram_url,
      :google_maps_url,
      :verified,
      :status,
      :approval_status,
      :city_id
    ])
    |> validate_required([:name, :type])
    |> validate_inclusion(:type, @types)
    |> validate_inclusion(:status, @statuses)
    |> validate_inclusion(:approval_status, @approval_statuses)
    |> maybe_generate_slug()
    |> unique_constraint(:slug)
  end

  defp maybe_generate_slug(cs) do
    case {get_field(cs, :slug), get_field(cs, :name)} do
      {nil, name} when is_binary(name) -> put_change(cs, :slug, Slug.slugify(name))
      _ -> cs
    end
  end
end
