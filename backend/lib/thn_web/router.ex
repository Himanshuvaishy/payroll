defmodule ThnWeb.Router do
  use ThnWeb, :router

  pipeline :api do
    plug :accepts, ["json"]
  end

  pipeline :auth do
    plug Thn.Auth.Pipeline
  end

  pipeline :require_auth do
    plug Guardian.Plug.EnsureAuthenticated
  end

  pipeline :require_candidate do
    plug Thn.Auth.RequireRole, role: :candidate
  end

  pipeline :require_employer do
    plug Thn.Auth.RequireRole, role: :employer
  end

  pipeline :require_admin do
    plug Thn.Auth.RequireRole, role: :admin
  end

  # ── Per-route rate-limit pipelines ────────────────────────────────
  # Each pipeline composes ThnWeb.Plugs.RateLimit with a bucket name and
  # window so we can mix and match per route. See lib/thn_web/plugs/rate_limit.ex.

  pipeline :rate_limit_apply_started do
    plug ThnWeb.Plugs.RateLimit,
      bucket: "apply_started",
      scale_ms: 300_000,   # 5 minutes
      limit: 10,           # 10 bumps / 5 min / IP
      key: :ip
  end

  pipeline :rate_limit_parse_jd do
    plug ThnWeb.Plugs.RateLimit,
      bucket: "parse_jd",
      scale_ms: 3_600_000, # 1 hour
      limit: 20,           # 20 Claude calls / hour / user — protects $ + Anthropic quota
      key: :user
  end

  # ------ Public API ------
  # Mounted under "/api/ats" by PayrollWeb.Router (forward strips the prefix).
  # See lib/payroll_web/router.ex.
  scope "/", ThnWeb do
    pipe_through [:api, :auth]

    # Liveness probe for UptimeRobot / external monitors.
    get "/health", HealthController, :show

    # Auth
    post "/auth/otp/send", AuthController, :send_otp
    post "/auth/otp/verify", AuthController, :verify_otp
    post "/auth/logout", AuthController, :logout
    get "/auth/me", AuthController, :me
    put "/auth/me", AuthController, :update_me
    put "/auth/switch-role", AuthController, :switch_role

    # Taxonomy + public reads
    get "/cities", CityController, :index
    get "/cities/:slug", CityController, :show
    get "/departments", DepartmentController, :index
    get "/departments/:slug", DepartmentController, :show
    get "/colleges", CollegeController, :index
    get "/colleges/:slug", CollegeController, :show

    # Job browsing
    get "/jobs", JobController, :index
    get "/jobs/:slug", JobController, :show

    # Public funnel counter — IP-rate-limited (10 / 5 min per IP) to stop
    # competitors curl-looping to inflate or sabotage someone's funnel.
    scope "/jobs/:slug" do
      pipe_through :rate_limit_apply_started
      post "/apply-started", JobController, :apply_started
      # Anonymous application: name+phone+email+resume, no account/OTP.
      # Same IP rate limit as apply-started. Himanshu 2026-06-11.
      post "/apply-public", PublicApplyController, :create
    end

    # Resume → {name, phone, email} extraction for the public apply
    # form's autofill. Anonymous; costs an AI call per hit, so it sits
    # behind the same IP rate-limit bucket as apply-started.
    scope "/" do
      pipe_through :rate_limit_apply_started
      post "/resume-extract", PublicApplyController, :extract
    end

    # Company public profile
    get "/companies/:slug", CompanyController, :show
  end

  # ------ Candidate-only ------
  scope "/candidate", ThnWeb.Candidate, as: :candidate do
    pipe_through [:api, :auth, :require_auth, :require_candidate]

    get "/profile", ProfileController, :show
    put "/profile", ProfileController, :update
    post "/profile/resume", ProfileController, :upload_resume
    post "/profile/picture", ProfileController, :upload_picture

    resources "/experiences", ExperienceController, except: [:new, :edit]
    resources "/documents", DocumentController, only: [:index, :create, :delete]

    get "/applications", ApplicationController, :index
    post "/applications", ApplicationController, :create
    get "/applications/:id", ApplicationController, :show
    delete "/applications/:id", ApplicationController, :withdraw
  end

  # ------ Employer-only ------
  scope "/employer", ThnWeb.Employer, as: :employer do
    pipe_through [:api, :auth, :require_auth, :require_employer]

    get "/dashboard", DashboardController, :overview

    get "/company", CompanyController, :show
    put "/company", CompanyController, :update
    post "/company/logo", CompanyController, :upload_logo

    resources "/jobs", JobController, except: [:new, :edit]
    post "/jobs/:id/publish", JobController, :publish
    post "/jobs/:id/close", JobController, :close
    post "/jobs/attachments", JobController, :upload_attachment

    # JD parser hits the Anthropic API — costs real money. Per-user rate limit.
    scope "/" do
      pipe_through :rate_limit_parse_jd
      post "/jobs/parse-jd", JdController, :parse
      # Same rate-limit pool — the notes "Auto-Articulate" button on
      # the pipeline modal also bills against Anthropic per click.
      post "/ai/polish-text", AiController, :polish_text
    end

    # HR-customized WhatsApp templates keyed by ATS pipeline stage.
    # Frontend Pipeline page fetches once on mount; falls back to
    # hardcoded defaults when HR hasn't created a template for a
    # given stage. Divya 2026-06-09.
    get "/whatsapp-templates", WhatsAppTemplatesController, :index

    get "/applicants", ApplicantController, :index
    get "/applicants/database", ApplicantController, :database
    # Soft-delete an application — flips status to "withdrawn" so
    # the row drops off active lists but stays for audit.
    delete "/applicants/:id", ApplicantController, :delete
    # Employer-side edit on a candidate User (name / phone / email).
    put "/candidates/:id", CandidateController, :update
    delete "/candidates/:id", CandidateController, :delete
    # Bulk resume import — Divya drops WhatsApp PDFs/DOCXs here, system
    # auto-extracts Name/Phone/Email/College and creates a candidate
    # User + Profile with the file attached. No application row created
    # (sits in talent pool until pushed to a job's pipeline).
    post "/applicants/import-resume", ImportController, :create
    # Manual no-resume entry — walk-ins / WhatsApp-text candidates.
    # Creates the candidate (same find-or-create-by-phone as imports)
    # and, when job_id is given, an Application row so the person
    # lands directly on Pipeline. job_id="other" targets the
    # "Other (Decide later)" bucket. Himanshu 2026-06-12.
    post "/applicants/manual", ImportController, :manual_add
    # Talent pool — list view + detail view of every imported candidate
    # that hasn't been added to a job yet. The import success card
    # links to /talent-pool/:id so HR can verify what landed.
    get "/talent-pool", ImportController, :talent_pool
    get "/talent-pool/:id", ImportController, :talent_pool_show
    # Promote a sourced candidate to a real applicant on a specific job.
    # Body: %{"job_id" => "<uuid>"}. Creates the Application row,
    # candidate drops off the talent-pool list + appears in Applicants.
    post "/talent-pool/:id/add-to-job", ImportController, :add_to_job
    # "Other / Decide later" bucket — auto-creates a catch-all draft
    # job per company and adds the candidate to it. For when HR wants
    # to source the candidate but hasn't decided on the specific
    # role yet. Divya 2026-06-10.
    post "/talent-pool/:id/add-to-other", ImportController, :add_to_other
    # Bulk WhatsApp from the Pipeline multi-select — one item per
    # selected applicant, fanned out via Payroll.SMS (WhatsApp-first,
    # SMS fallback). Himanshu 2026-06-12.
    post "/applicants/bulk-whatsapp", ApplicantController, :bulk_whatsapp
    # NOTE: more-specific routes BEFORE :id catch-all
    get "/applicants/preview-employee-code", ApplicantController, :preview_employee_code
    get "/applicants/:id", ApplicantController, :show
    put "/applicants/:id/status", ApplicantController, :update_status
    put "/applicants/:id/note", ApplicantController, :update_note
    # Reassign an applicant to a different job within the same company.
    # Primary use case: "Other (Decide later)" bucket — HR sources first,
    # picks the actual role later via the Edit form's Job dropdown.
    # Divya 2026-06-10.
    put "/applicants/:id/job", ApplicantController, :reassign_job
    # Phase 4 Hire→Onboard handoff — see lib/payroll/ats_bridge.ex
    post "/applicants/:id/onboard", ApplicantController, :onboard

    resources "/institutes", InstituteController, only: [:index, :create, :update, :delete]
    post "/institutes/import", InstituteController, :import_bulk
    post "/institutes/:id/merge", InstituteController, :merge_into

    # Employer-create on catalog tables — admin still owns the rest of
    # the CRUD. Lets HR add a missing city/department inline from the
    # job form without waiting for a platform admin.
    post "/cities", CatalogController, :create_city
    post "/departments", CatalogController, :create_department

    resources "/members", MemberController, only: [:index, :create, :update, :delete]
    resources "/wa-templates", WaTemplateController, only: [:index, :create, :update, :delete]

    resources "/interviews", InterviewController, only: [:index, :create, :update, :delete]
    resources "/career-levels", CareerLevelController, only: [:index, :create, :update, :delete]
  end

  # ------ Admin-only ------
  scope "/admin", ThnWeb.Admin, as: :admin do
    pipe_through [:api, :auth, :require_auth, :require_admin]

    get "/stats", DashboardController, :stats

    resources "/cities", CityController, except: [:new, :edit]
    resources "/departments", DepartmentController, except: [:new, :edit]
    resources "/colleges", CollegeController, except: [:new, :edit]
    resources "/companies", CompanyController, except: [:new, :edit]
    post "/companies/:id/verify", CompanyController, :verify
    post "/companies/:id/suspend", CompanyController, :suspend
    post "/companies/:id/approve", CompanyController, :approve
    post "/companies/:id/reject", CompanyController, :reject
    post "/companies/:id/restore", CompanyController, :restore

    resources "/jobs", JobController, except: [:new, :edit, :create]
    resources "/users", UserController, only: [:index, :show, :update, :delete]
    post "/users/:id/disable", UserController, :disable
    post "/users/:id/enable", UserController, :enable
    post "/users/:id/grant-admin", UserController, :grant_admin
    post "/users/:id/revoke-admin", UserController, :revoke_admin
    post "/users/:id/impersonate", UserController, :impersonate

    get "/applications", ApplicationController, :index
    get "/applications/:id", ApplicationController, :show
    put "/applications/:id/status", ApplicationController, :update_status
    put "/applications/:id/note", ApplicationController, :update_note
    post "/applications/bulk", ApplicationController, :bulk

    get "/audit", AuditController, :index

    resources "/institutes", InstituteController, only: [:index, :create, :update, :delete]
    post "/institutes/import", InstituteController, :import_bulk
    post "/institutes/:id/merge", InstituteController, :merge_into
  end

  # Enable LiveDashboard in development
  if Application.compile_env(:thn, :dev_routes) do
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through [:fetch_session, :protect_from_forgery]

      live_dashboard "/dashboard", metrics: PayrollWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end
  end
end
