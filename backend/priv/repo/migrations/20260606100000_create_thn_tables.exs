defmodule Payroll.Repo.Migrations.CreateThnTables do
  @moduledoc """
  Consolidated port of the tryamigo/thnindia ATS schema into the payroll
  Postgres database. Every table is prefixed with `thn_` so it can coexist
  with payroll's own tables (which share no naming overlap by accident).

  This migration folds together 30 sequential migrations from the THN repo
  (20260516000001..20260603000001) into a single create-table-first form.
  Data backfills (UPDATE companies SET approval_status = 'approved' etc.)
  are intentionally skipped because we're starting fresh in payroll's DB.

  All PKs are UUID (`:binary_id`). Payroll uses integer PKs in its own
  tables — the two coexist without conflict, and the bridge table
  `thn_payroll_links` (next migration) connects them.
  """
  use Ecto.Migration

  def change do
    # --- thn_users -------------------------------------------------------
    # Folds:
    #   20260516000001_create_users
    #   20260518000001_multi_role_users (drops :role, adds :roles + :active_role)
    create table(:thn_users, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :phone, :string, null: false
      add :email, :string
      add :name, :string
      add :roles, {:array, :string}, null: false, default: []
      add :active_role, :string
      add :active, :boolean, null: false, default: true
      add :last_login_at, :utc_datetime
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_users, [:phone], name: :thn_users_phone_index)
    create unique_index(:thn_users, [:email],
             where: "email IS NOT NULL",
             name: :thn_users_email_index
           )

    # --- thn_otp_codes ---------------------------------------------------
    # Folds: 20260516000002_create_otp_codes
    create table(:thn_otp_codes, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :phone, :string, null: false
      add :code_hash, :string, null: false
      add :expires_at, :utc_datetime, null: false
      add :consumed_at, :utc_datetime
      add :attempts, :integer, null: false, default: 0
      add :purpose, :string, null: false, default: "login"
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_otp_codes, [:phone, :consumed_at], name: :thn_otp_codes_phone_consumed_at_index)
    create index(:thn_otp_codes, [:expires_at], name: :thn_otp_codes_expires_at_index)

    # --- thn_cities ------------------------------------------------------
    # Folds: 20260516000003_create_cities
    create table(:thn_cities, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :name, :string, null: false
      add :slug, :string, null: false
      add :state, :string
      add :image_url, :string
      add :position, :integer, default: 0
      add :active, :boolean, null: false, default: true
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_cities, [:slug], name: :thn_cities_slug_index)

    # --- thn_departments -------------------------------------------------
    # Folds: 20260516000004_create_departments
    create table(:thn_departments, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :name, :string, null: false
      add :slug, :string, null: false
      add :icon_emoji, :string
      add :description, :text
      add :position, :integer, default: 0
      add :active, :boolean, null: false, default: true
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_departments, [:slug], name: :thn_departments_slug_index)

    # --- thn_colleges ----------------------------------------------------
    # Folds: 20260516000005_create_colleges
    create table(:thn_colleges, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :name, :string, null: false
      add :slug, :string, null: false
      add :city_id, references(:thn_cities, type: :binary_id, on_delete: :nilify_all)
      add :address, :text
      add :website_url, :string
      add :logo_url, :string
      add :verified, :boolean, null: false, default: false
      add :active, :boolean, null: false, default: true
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_colleges, [:slug], name: :thn_colleges_slug_index)
    create index(:thn_colleges, [:city_id], name: :thn_colleges_city_id_index)

    # --- thn_companies ---------------------------------------------------
    # Folds:
    #   20260516000006_create_companies
    #   20260518000005_company_extended_fields  (industry/state/contact/social/approval_status)
    #   20260601000001_add_company_city_text   (city_text)
    create table(:thn_companies, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :name, :string, null: false
      add :slug, :string, null: false
      add :type, :string, null: false, default: "hotel"
      add :logo_url, :string
      add :banner_url, :string
      add :description, :text
      add :website, :string
      add :city_id, references(:thn_cities, type: :binary_id, on_delete: :nilify_all)
      add :city_text, :string
      add :address, :text
      add :size, :string
      add :verified, :boolean, null: false, default: false
      add :status, :string, null: false, default: "active"
      add :industry, :string
      add :state, :string
      add :contact_email, :string
      add :contact_phone, :string
      add :linkedin_url, :string
      add :instagram_url, :string
      add :google_maps_url, :string
      add :approval_status, :string, null: false, default: "pending"
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_companies, [:slug], name: :thn_companies_slug_index)
    create index(:thn_companies, [:city_id], name: :thn_companies_city_id_index)
    create index(:thn_companies, [:status], name: :thn_companies_status_index)

    # --- thn_employer_profiles -------------------------------------------
    # Folds: 20260516000007_create_employer_profiles
    create table(:thn_employer_profiles, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :user_id, references(:thn_users, type: :binary_id, on_delete: :delete_all), null: false
      add :company_id, references(:thn_companies, type: :binary_id, on_delete: :delete_all), null: false
      add :title, :string
      add :can_post_jobs, :boolean, null: false, default: true
      add :can_view_applicants, :boolean, null: false, default: true
      add :is_primary, :boolean, null: false, default: false
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_employer_profiles, [:user_id, :company_id],
             name: :thn_employer_profiles_user_id_company_id_index
           )
    create index(:thn_employer_profiles, [:company_id], name: :thn_employer_profiles_company_id_index)

    # --- thn_candidate_profiles ------------------------------------------
    # Folds:
    #   20260516000008_create_candidate_profiles
    #   20260530000002_add_college_other       (college_other)
    #   20260601000002_add_candidate_location_city_other (location_city_other)
    create table(:thn_candidate_profiles, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :user_id, references(:thn_users, type: :binary_id, on_delete: :delete_all), null: false
      add :college_id, references(:thn_colleges, type: :binary_id, on_delete: :nilify_all)
      add :college_other, :string
      add :headline, :string
      add :bio, :text
      add :dob, :date
      add :gender, :string
      add :location_city_id, references(:thn_cities, type: :binary_id, on_delete: :nilify_all)
      add :location_city_other, :string
      add :resume_url, :string
      add :profile_pic_url, :string
      add :years_experience, :integer, default: 0
      add :expected_salary_min, :integer
      add :expected_salary_max, :integer
      add :available_from, :date
      add :languages, {:array, :string}, default: []
      add :skills, {:array, :string}, default: []
      add :status, :string, null: false, default: "open_to_work"
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_candidate_profiles, [:user_id], name: :thn_candidate_profiles_user_id_index)
    create index(:thn_candidate_profiles, [:location_city_id], name: :thn_candidate_profiles_location_city_id_index)
    create index(:thn_candidate_profiles, [:college_id], name: :thn_candidate_profiles_college_id_index)
    create index(:thn_candidate_profiles, [:status], name: :thn_candidate_profiles_status_index)

    # --- thn_candidate_experiences ---------------------------------------
    # Folds: 20260516000009_create_candidate_experiences
    create table(:thn_candidate_experiences, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :candidate_profile_id,
          references(:thn_candidate_profiles, type: :binary_id, on_delete: :delete_all),
          null: false
      add :company_name, :string, null: false
      add :role, :string, null: false
      add :department_id, references(:thn_departments, type: :binary_id, on_delete: :nilify_all)
      add :start_date, :date
      add :end_date, :date
      add :current, :boolean, null: false, default: false
      add :description, :text
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_candidate_experiences, [:candidate_profile_id],
             name: :thn_candidate_experiences_candidate_profile_id_index
           )

    # --- thn_jobs --------------------------------------------------------
    # Folds:
    #   20260516000010_create_jobs
    #   20260518000002_extend_jobs_and_screening  (hiring_type/location_text/duration_label/shift_timing/weekly_off)
    #   20260530000001_add_job_attachments        (attachments map)
    #   20260601000003_add_job_custom_fields      (department_other/city_other/experience_text)
    #   20260602000003_add_job_funnel_counters    (apply_started_count)
    create table(:thn_jobs, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :company_id, references(:thn_companies, type: :binary_id, on_delete: :delete_all), null: false
      add :posted_by_user_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all)
      add :title, :string, null: false
      add :slug, :string, null: false
      add :department_id, references(:thn_departments, type: :binary_id, on_delete: :nilify_all)
      add :department_other, :string
      add :city_id, references(:thn_cities, type: :binary_id, on_delete: :nilify_all)
      add :city_other, :string
      add :role_type, :string, null: false, default: "full_time"
      add :hiring_type, :string, null: false, default: "full_time"
      add :location_text, :string
      add :duration_label, :string
      add :shift_timing, :string
      add :weekly_off, :string
      add :description, :text
      add :requirements, :text
      add :benefits, :text
      add :salary_min, :integer
      add :salary_max, :integer
      add :salary_period, :string, default: "monthly"
      add :experience_min, :integer, default: 0
      add :experience_max, :integer
      add :experience_text, :string
      add :openings, :integer, null: false, default: 1
      add :status, :string, null: false, default: "draft"
      add :published_at, :utc_datetime
      add :expires_at, :utc_datetime
      add :application_deadline, :date
      add :views_count, :integer, null: false, default: 0
      add :apply_started_count, :integer, null: false, default: 0
      add :attachments, :map, default: %{"items" => []}
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_jobs, [:slug], name: :thn_jobs_slug_index)
    create index(:thn_jobs, [:company_id], name: :thn_jobs_company_id_index)
    create index(:thn_jobs, [:city_id], name: :thn_jobs_city_id_index)
    create index(:thn_jobs, [:department_id], name: :thn_jobs_department_id_index)
    create index(:thn_jobs, [:status], name: :thn_jobs_status_index)
    create index(:thn_jobs, [:role_type], name: :thn_jobs_role_type_index)
    create index(:thn_jobs, [:published_at], name: :thn_jobs_published_at_index)

    # --- thn_applications ------------------------------------------------
    # Folds:
    #   20260516000011_create_applications
    #   20260601000004_add_application_seen_at  (seen_at + job_id/seen_at idx)
    #   20260603000001_add_application_notes    (notes)
    create table(:thn_applications, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :job_id, references(:thn_jobs, type: :binary_id, on_delete: :delete_all), null: false
      add :candidate_user_id, references(:thn_users, type: :binary_id, on_delete: :delete_all), null: false
      add :status, :string, null: false, default: "applied"
      add :cover_letter, :text
      add :resume_url_snapshot, :string
      add :status_updated_at, :utc_datetime
      add :status_updated_by_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all)
      add :seen_at, :utc_datetime
      add :notes, :text
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_applications, [:job_id, :candidate_user_id],
             name: :thn_applications_job_id_candidate_user_id_index
           )
    create index(:thn_applications, [:candidate_user_id],
             name: :thn_applications_candidate_user_id_index
           )
    create index(:thn_applications, [:status], name: :thn_applications_status_index)
    create index(:thn_applications, [:job_id, :seen_at],
             name: :thn_applications_job_id_seen_at_index
           )

    # --- thn_screening_questions -----------------------------------------
    # Folds:
    #   20260518000002_extend_jobs_and_screening (table create)
    #   20260518000007_screening_question_types  (question_type/options)
    create table(:thn_screening_questions, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :job_id, references(:thn_jobs, type: :binary_id, on_delete: :delete_all), null: false
      add :question, :text, null: false
      add :required, :boolean, null: false, default: true
      add :position, :integer, null: false, default: 0
      add :question_type, :string, null: false, default: "short_text"
      add :options, {:array, :string}, default: []
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_screening_questions, [:job_id],
             name: :thn_screening_questions_job_id_index
           )

    # --- thn_application_answers -----------------------------------------
    # Folds: 20260518000002_extend_jobs_and_screening (second create_table)
    create table(:thn_application_answers, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :application_id, references(:thn_applications, type: :binary_id, on_delete: :delete_all),
          null: false
      add :screening_question_id,
          references(:thn_screening_questions, type: :binary_id, on_delete: :delete_all),
          null: false
      add :answer, :text, null: false
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_application_answers, [:application_id],
             name: :thn_application_answers_application_id_index
           )
    create unique_index(:thn_application_answers, [:application_id, :screening_question_id],
             name: :thn_application_answers_application_id_screening_question_id_index
           )

    # --- thn_company_members ---------------------------------------------
    # Folds: 20260518000003_company_members
    # The source migration's INSERT-from-employer_profiles backfill is
    # intentionally omitted (fresh DB — nothing to backfill).
    create table(:thn_company_members, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :company_id, references(:thn_companies, type: :binary_id, on_delete: :delete_all), null: false
      add :user_id, references(:thn_users, type: :binary_id, on_delete: :delete_all), null: false
      add :membership_role, :string, null: false, default: "admin"
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_company_members, [:company_id, :user_id],
             name: :thn_company_members_company_id_user_id_index
           )
    create index(:thn_company_members, [:user_id], name: :thn_company_members_user_id_index)

    # --- thn_company_wa_templates ----------------------------------------
    # Folds: 20260518000004_wa_templates (source table is :company_wa_templates)
    create table(:thn_company_wa_templates, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :company_id, references(:thn_companies, type: :binary_id, on_delete: :delete_all),
          null: false
      add :key, :string, null: false
      add :title, :string, null: false
      add :body, :text, null: false
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create unique_index(:thn_company_wa_templates, [:company_id, :key],
             name: :thn_company_wa_templates_company_id_key_index
           )

    # --- thn_candidate_documents -----------------------------------------
    # Folds: 20260518000006_candidate_documents
    create table(:thn_candidate_documents, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :user_id, references(:thn_users, type: :binary_id, on_delete: :delete_all), null: false
      add :name, :string, null: false
      add :doc_type, :string, null: false, default: "resume"
      add :url, :text, null: false
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_candidate_documents, [:user_id],
             name: :thn_candidate_documents_user_id_index
           )

    # --- thn_institutes --------------------------------------------------
    # Folds: 20260601000005_create_institutes
    create table(:thn_institutes, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :name, :string, null: false
      add :address, :string
      add :city, :string
      add :state, :string
      add :phones, {:array, :string}, default: []
      add :emails, {:array, :string}, default: []
      add :comments, :text
      add :created_by_user_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all)
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    # Case-insensitive uniqueness on name — duplicate-detection at insert time.
    create unique_index(:thn_institutes, ["lower(name)"], name: :thn_institutes_name_lower_idx)
    create index(:thn_institutes, [:state], name: :thn_institutes_state_index)
    create index(:thn_institutes, [:city], name: :thn_institutes_city_index)

    # --- thn_admin_actions -----------------------------------------------
    # Folds: 20260602000001_create_admin_actions
    # NOTE: source table had no timestamps() — only :occurred_at default now().
    create table(:thn_admin_actions, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :admin_user_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all),
          null: false
      add :impersonating_user_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all)
      add :action, :string, null: false
      add :target_type, :string, null: false
      add :target_id, :string
      add :before, :map
      add :after, :map
      add :reason, :text
      add :occurred_at, :utc_datetime, null: false, default: fragment("now()")
    end

    create index(:thn_admin_actions, [:admin_user_id, :occurred_at],
             name: :thn_admin_actions_admin_user_id_occurred_at_index
           )
    create index(:thn_admin_actions, [:target_type, :target_id],
             name: :thn_admin_actions_target_type_target_id_index
           )
    create index(:thn_admin_actions, [:occurred_at],
             name: :thn_admin_actions_occurred_at_index
           )

    # --- thn_interviews --------------------------------------------------
    # Folds: 20260602000002_create_interviews
    create table(:thn_interviews, primary_key: false) do
      add :id, :binary_id, primary_key: true
      add :application_id,
          references(:thn_applications, type: :binary_id, on_delete: :delete_all),
          null: false
      add :scheduled_at, :utc_datetime, null: false
      add :duration_min, :integer, null: false, default: 30
      add :mode, :string, null: false
      add :location, :string
      add :notes, :text
      add :status, :string, null: false, default: "scheduled"
      add :created_by_user_id, references(:thn_users, type: :binary_id, on_delete: :nilify_all)
      add :inserted_at, :utc_datetime, null: false
      add :updated_at, :utc_datetime, null: false
    end

    create index(:thn_interviews, [:application_id],
             name: :thn_interviews_application_id_index
           )
    create index(:thn_interviews, [:scheduled_at],
             name: :thn_interviews_scheduled_at_index
           )
  end
end
