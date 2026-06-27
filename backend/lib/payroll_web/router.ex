defmodule PayrollWeb.Router do
  use PayrollWeb, :router

  pipeline :api do
    plug :accepts, ["json"]
  end

  pipeline :authenticated do
    plug PayrollWeb.Plugs.Authenticate
    plug PayrollWeb.Plugs.LoadScope
  end

  pipeline :task_manager_api do
    plug PayrollWeb.Plugs.RateLimit, max: 60, window_ms: 60_000
    plug PayrollWeb.Plugs.TaskManagerAuth
  end

  # Anonymous public endpoints that have a side effect (e.g. send an SMS) and
  # therefore need abuse protection. Per-IP, 5 requests / minute.
  pipeline :public_throttled do
    plug PayrollWeb.Plugs.RateLimit, max: 5, window_ms: 60_000
  end

  scope "/api/v1", PayrollWeb do
    pipe_through :api

    get "/health", HealthController, :show

    post "/auth/register", AuthController, :register
    post "/auth/register/phone/start", AuthController, :register_phone_start
    post "/auth/register/phone/verify", AuthController, :register_phone_verify
    post "/auth/login", AuthController, :login
    post "/auth/otp/request", AuthController, :otp_request
    post "/auth/otp/verify", AuthController, :otp_verify
    post "/auth/forgot-password", AuthController, :forgot_password
    post "/auth/reset-password", AuthController, :reset_password

    # Public invitation endpoints (no auth)
    get "/invitations/:token", InvitationController, :show
    post "/invitations/:token/accept", InvitationController, :accept

    # Public translate endpoint — used by the auto-translate hook on every
    # page including unauthenticated ones (login / register). Must NOT
    # require auth or the login page hits 401 and the api helper redirects
    # back to /login, causing an infinite refresh loop.
    post "/translate", TranslateController, :translate
  end

  # ---------------------------------------------------------------------
  # Task-manager read-only API (X-API-Key + rate limit)
  # Used by task.amigo.gg to know which Salad House employees are off on
  # a given date so its daily task generator can skip them.
  # ---------------------------------------------------------------------
  scope "/api/v1", PayrollWeb do
    pipe_through [:api, :task_manager_api]

    get "/absences", PublicApiController, :absences
    get "/vacations", PublicApiController, :vacations
    get "/attendance", PublicApiController, :attendance
  end

  # Public, rate-limited account-deletion request (no auth) — backs the
  # /account-deletion web page required by Google Play's account-deletion
  # policy. Notifies the team by SMS; no account is modified automatically.
  scope "/api/v1", PayrollWeb do
    pipe_through [:api, :public_throttled]

    post "/account-deletion-requests", AccountDeletionController, :create
  end

  # ---------------------------------------------------------------------
  # KIOSK MODE — shared-phone attendance flow
  # ---------------------------------------------------------------------
  # No bearer-user auth; instead the kiosk app sends a kiosk_token in
  # `Authorization: Bearer <token>`. The KioskController's own
  # `authenticate_kiosk` plug resolves the token to a company. Each
  # request also carries an employee_id + their 4-digit PIN, verified
  # in Payroll.Kiosk.verify_pin/2. Failed attempts trigger a lockout
  # window. See backend/lib/payroll/kiosk.ex for the full design.
  scope "/api/v1/kiosk", PayrollWeb do
    pipe_through :api

    get "/roster", KioskController, :roster
    post "/check-in", KioskController, :check_in
    post "/check-out", KioskController, :check_out
  end

  scope "/api/v1", PayrollWeb do
    pipe_through [:api, :authenticated]

    # ── ATS Single-Sign-On bridge ──────────────────────────────────
    # Called by the ModeToggle pill in the topbar. Returns a Guardian
    # JWT scoped to /api/ats/*. Path intentionally does NOT start with
    # "/ats/" so the frontend api client (lib/api.ts) treats it as a
    # payroll call (uses payroll_token) instead of routing it to the
    # ATS-side base with ats_token (which doesn't exist yet at handoff
    # time). See lib/payroll/ats_bridge.ex.
    post "/ats-handoff", AtsHandshakeController, :handoff
    # Legacy alias kept for one release in case any client cached the
    # old path. Remove after Phase 6.
    post "/ats/sso-handoff", AtsHandshakeController, :handoff

    get "/me", AuthController, :me
    patch "/me", AuthController, :update_me
    put "/me", AuthController, :update_me
    post "/me/avatar", AuthController, :upload_avatar
    delete "/me/avatar", AuthController, :delete_avatar

    # Mobile app posts its FCM token here after every sign-in (and
    # whenever Android rotates the token). One row per device per
    # user; backend uses these to fan out shift-start push
    # reminders via the Payroll.ShiftReminderCron.
    post "/devices/register", DeviceController, :register

    get "/dashboard", DashboardController, :show
    get "/compliance", ComplianceController, :index

    # Company profile — admins/owners can read & edit; employees can read.
    get "/company", CompanyController, :show
    patch "/company", CompanyController, :update
    put "/company", CompanyController, :update

    # Per-company shifts. Replaces the hardcoded 4 codes
    # (morning / evening / tech / ops) with admin-editable rows.
    # Read is open to all members so the employee app can render
    # their own shift cutoff; write is admin-only (enforced in
    # both controller + Payroll.Shifts).
    get "/shifts", ShiftController, :index
    post "/shifts", ShiftController, :create
    patch "/shifts/:id", ShiftController, :update
    put "/shifts/:id", ShiftController, :update
    delete "/shifts/:id", ShiftController, :delete

    # One-day "event shifts" — custom timings for a particular date
    # with explicitly assigned employees. Added 2026-05-28 per Shashank.
    # See Payroll.Shifts.create_event_shift/2 for the rationale.
    get "/shift-events", ShiftEventController, :index
    post "/shift-events", ShiftEventController, :create
    delete "/shift-events/:id", ShiftEventController, :delete

    # Team Check-In — accepts owner/admin users AND kiosk-mode device
    # users. The kiosk_mode flag is set on a User row (see migration
    # 20260601200000_add_kiosk_mode_to_users); when true, the user
    # logs in normally via OTP and lands on /kiosk-mode in the web UI
    # but can still call THESE endpoints to mark attendance. See
    # PayrollWeb.AttendanceController.admin_check_in/2.
    post "/admin/attendance/check-in", AttendanceController, :admin_check_in
    post "/admin/attendance/check-out", AttendanceController, :admin_check_out

    # Manage which users are "kiosk devices" (phones left at entrances).
    # Owner/admin only. See PayrollWeb.AdminDeviceController.
    get "/admin/devices", AdminDeviceController, :index
    post "/admin/devices", AdminDeviceController, :create
    put "/admin/devices/:user_id/kiosk-mode", AdminDeviceController, :update
    delete "/admin/devices/:user_id", AdminDeviceController, :delete

    # HR message templates — onboarding emails, trial invites, cold
    # outreach, relieving copy, etc. See PayrollWeb.AdminTemplateController
    # + Payroll.HR.Templates. Viewer-gated (owner/admin/hr); each
    # company sees only its own templates. Seeded from Om's
    # HR_Templates.pdf on the migration that creates the table.
    get "/admin/templates", AdminTemplateController, :index
    post "/admin/templates", AdminTemplateController, :create
    # Bulk-update sort_order from drag-drop reorder on /admin/templates.
    # Body: {"items": [{"id": 12, "sort_order": 0}, …]}.
    post "/admin/templates/reorder", AdminTemplateController, :reorder
    get "/admin/templates/:id", AdminTemplateController, :show
    patch "/admin/templates/:id", AdminTemplateController, :update
    put "/admin/templates/:id", AdminTemplateController, :update
    delete "/admin/templates/:id", AdminTemplateController, :delete
    post "/admin/templates/:id/preview", AdminTemplateController, :preview
    # File attachment per template (single PDF / DOC / image, 10 MB
    # cap). HR uploads e.g. a job-brief PDF once and downloads it to
    # attach manually when sending the template via email/WhatsApp.
    post "/admin/templates/:id/attachment", AdminTemplateController, :upload_attachment
    delete "/admin/templates/:id/attachment", AdminTemplateController, :delete_attachment

    # Kiosk Mode (DORMANT) — earlier shared-device design that used a
    # separate kiosk_token + per-employee PIN. Replaced by the simpler
    # Team Check-In above (owner is already authenticated, no extra
    # token / PIN needed). Routes kept temporarily for the dev test
    # fixtures; safe to delete in a later cleanup along with the
    # kiosk_tokens / employee_pins tables.
    get "/admin/kiosks", AdminKioskController, :index
    post "/admin/kiosks", AdminKioskController, :create
    delete "/admin/kiosks/:id", AdminKioskController, :delete
    put "/admin/employees/:id/pin", AdminKioskController, :set_pin
    delete "/admin/employees/:id/pin", AdminKioskController, :remove_pin

    get "/documents", DocumentController, :index
    post "/documents", DocumentController, :create
    delete "/documents/:id", DocumentController, :delete

    get "/notifications", NotificationController, :index
    get "/notifications/unread-count", NotificationController, :unread_count
    post "/notifications/:id/read", NotificationController, :mark_read
    post "/notifications/read-all", NotificationController, :mark_all_read

    # Lightweight badge counts for the sidebar — polled by the frontend
    # every 30s. Returns {leaves, late_reviews, reimbursements, total}.
    get "/approvals/summary", DashboardController, :approvals_summary
    # Full pending-approvals list for the dedicated /admin/approvals
    # page: leaves + late check-ins + reimbursements in one response.
    get "/approvals", DashboardController, :approvals
    # Mark a sidebar surface as "seen" so its red badge clears until a
    # new item arrives. Called when admins visit /reimbursements or
    # /admin/attendance. Returns the fresh summary.
    post "/approvals/seen", DashboardController, :mark_approvals_seen

    # Teams (called "departments" at the schema level). Used by the
    # admin Teams page and by the invite wizard's team dropdown.
    get "/departments", DepartmentController, :index
    get "/departments/:id", DepartmentController, :show
    post "/departments", DepartmentController, :create
    patch "/departments/:id", DepartmentController, :update
    delete "/departments/:id", DepartmentController, :delete
    post "/departments/:id/members", DepartmentController, :add_members

    get "/employees", EmployeeController, :index
    post "/employees", EmployeeController, :create
    get "/employees/me", EmployeeController, :me
    get "/employees/:id/profile", EmployeeController, :profile
    # ATS hiring history (Phase 5) — returns nil/empty list for
    # employees that didn't come through the ATS Hire→Onboard flow.
    get "/employees/:id/hiring-history", EmployeeController, :hiring_history
    get "/employees/:id", EmployeeController, :show
    patch "/employees/:id", EmployeeController, :update
    put "/employees/:id", EmployeeController, :update
    delete "/employees/:id", EmployeeController, :delete
    post "/employees/:id/reactivate", EmployeeController, :reactivate
    # Per-day shift override. POST sets/updates the override for
    # ?date=YYYY-MM-DD, DELETE clears it. Lookup is in
    # Payroll.HR.shift_for_date/2.
    post "/employees/:id/shift-override", EmployeeController, :set_shift_override
    delete "/employees/:id/shift-override", EmployeeController, :clear_shift_override
    # Per-employee feature toggles (Amigo PayRoll / Task Manager / Recipe
    # Calculator). Surgical endpoint so HR (Om) can flip toggles across
    # teams without admin rights on the full employee record.
    # Divya 2026-06-10.
    put "/employees/:id/tool-access", EmployeeController, :update_tool_access

    # Admin invitation management
    get "/invitations", InvitationController, :index
    post "/invitations", InvitationController, :create
    post "/invitations/bulk", InvitationController, :bulk
    delete "/invitations/:id", InvitationController, :revoke

    get "/attendance/status", AttendanceController, :status
    post "/attendance/check-in", AttendanceController, :check_in
    post "/attendance/check-out", AttendanceController, :check_out
    get "/attendance/logs", AttendanceController, :admin_index
    get "/admin/attendance/roll-call", AttendanceController, :roll_call
    get "/admin/attendance/export.csv", AttendanceController, :export_csv
    get "/admin/attendance/summary.csv", AttendanceController, :summary_csv
    get "/admin/attendance/report.html", AttendanceController, :report_html
    get "/admin/attendance/report.json", AttendanceController, :report_json
    post "/admin/attendance/mark", AttendanceController, :mark_daily
    post "/admin/attendance/delete-mark", AttendanceController, :delete_mark
    patch "/admin/attendance/logs/:id", AttendanceController, :update_log
    # Admin/owner force-checkout for an employee who forgot to tap
    # out. Stamps check_out_at on the open log without requiring a
    # selfie or GPS. Per Divya 2026-06-08 — Ravi finished his shift
    # but forgot to mark on the shared kiosk.
    post "/admin/attendance/emergency-checkout",
      AttendanceController,
      :emergency_checkout
    get "/admin/attendance/pending-reviews", AttendanceController, :pending_reviews
    post "/admin/attendance/logs/:id/review", AttendanceController, :review

    # Multi-employee report aggregations. Today only late-coming;
    # over time this scope grows to hold attendance-summary,
    # leave-usage, etc. so each new report doesn't bloat
    # AttendanceController.
    get "/admin/reports/late", ReportController, :late_coming

    get "/pay-runs", PayrollController, :list_runs
    post "/pay-runs", PayrollController, :create_run
    post "/pay-runs/:id/generate", PayrollController, :generate
    post "/pay-runs/:id/lock", PayrollController, :lock

    get "/payslips", PayrollController, :list_payslips
    get "/payslips/me", PayrollController, :my_payslips
    post "/payslips/:payslip_id/adjustments", PayrollController, :add_adjustment
    delete "/payslip-items/:id", PayrollController, :delete_payslip_item
    delete "/pay-runs/:id", PayrollController, :delete_run

    get "/employees/:employee_id/salary", SalaryController, :show
    put "/employees/:employee_id/salary", SalaryController, :upsert
    get "/salary/suggest", SalaryController, :suggest

    get "/leave/types", LeaveController, :list_types

    # Read-only policy snapshot for the current employee — leave types
    # with rules + probation status + this-year balance. Drives the
    # in-app /leave-policy page so kitchen staff can see what they're
    # entitled to without opening the HR PDF.
    get "/leave/policy/me", LeaveController, :my_policy
    # Server-driven leave-type picker. Returns only the types the
    # caller is allowed to apply for on `?date=YYYY-MM-DD`. Emergency
    # Leave (EML) appears only if the caller has checked in today.
    # Used by web + mobile to gate the apply-leave dropdown.
    get "/leave/options", LeaveController, :leave_options
    post "/leave/types", LeaveController, :create_type
    patch "/leave/types/:id", LeaveController, :update_type
    delete "/leave/types/:id", LeaveController, :delete_type
    get "/leave/usage/me", LeaveController, :my_usage
    get "/leave/usage/:employee_id", LeaveController, :usage_for
    post "/leave/balance-adjustments", LeaveController, :adjust_balance
    get "/leave/balance-adjustments/:employee_id", LeaveController, :list_balance_adjustments
    get "/leave/holidays", LeaveController, :list_holidays
    # Admin-only holiday CRUD. Adding a holiday makes that date behave
    # the same as a Sunday — check-in/out disabled, excluded from leave
    # day count, no checkout reminders.
    post "/leave/holidays", LeaveController, :create_holiday
    patch "/leave/holidays/:id", LeaveController, :update_holiday
    delete "/leave/holidays/:id", LeaveController, :delete_holiday
    get "/leave/requests", LeaveController, :index
    post "/leave/requests", LeaveController, :create
    patch "/leave/requests/:id", LeaveController, :update
    post "/leave/requests/:id/approve", LeaveController, :approve
    post "/leave/requests/:id/reject", LeaveController, :reject
    # Employee-driven withdrawal (status -> cancelled). Allowed for
    # pending or approved-not-yet-started leaves. Admin still uses
    # DELETE for hard removal.
    post "/leave/requests/:id/cancel", LeaveController, :cancel
    delete "/leave/requests/:id", LeaveController, :delete

    get "/reimbursements", ReimbursementController, :index
    get "/reimbursements/by-employee", ReimbursementController, :by_employee
    get "/reimbursements/summary", ReimbursementController, :summary
    post "/reimbursements", ReimbursementController, :create
    patch "/reimbursements/:id", ReimbursementController, :update
    post "/reimbursements/:id/approve", ReimbursementController, :approve
    post "/reimbursements/:id/reject", ReimbursementController, :reject
    post "/reimbursements/:id/pay", ReimbursementController, :pay

    # Reimbursement types — list is open to all employees (needed for the
    # claim dropdown); create / update / delete are admin-only and enforced
    # inside the controller.
    get "/reimbursement-types", ReimbursementController, :list_types
    post "/reimbursement-types", ReimbursementController, :create_type
    patch "/reimbursement-types/:id", ReimbursementController, :update_type
    delete "/reimbursement-types/:id", ReimbursementController, :delete_type

    # Finance contacts — people on the accounts team who get pinged on
    # WhatsApp/SMS when an admin approves a reimbursement. Read is open
    # so the reimbursements page can show "(no finance contacts set up)"
    # hints; mutations are admin-only and enforced in the controller.
    get "/finance-contacts", ReimbursementController, :list_finance_contacts
    post "/finance-contacts", ReimbursementController, :create_finance_contact
    patch "/finance-contacts/:id", ReimbursementController, :update_finance_contact
    delete "/finance-contacts/:id", ReimbursementController, :delete_finance_contact

    get "/tax/declaration", TaxController, :my_declaration
    post "/tax/declarations/:declaration_id/items", TaxController, :add_item
    get "/tax/projection", TaxController, :projection
    get "/tax/projection/all", TaxController, :projection_all
  end

  # ── ATS module mount ─────────────────────────────────────────────────
  # The thnindia (ATS) Phoenix backend lives under lib/thn/ and lib/thn_web/.
  # Mounting it here makes every ATS route available at /api/ats/*. THN's
  # router defines its own pipelines (Guardian auth, role gates, rate
  # limits) — payroll's :authenticated / :api pipelines do NOT apply to
  # this prefix. The cross-product identity is the thn_payroll_links
  # bridge, used by Phase 4's Hire → Onboard handoff.
  forward "/api/ats", ThnWeb.Router

  if Application.compile_env(:payroll, :dev_routes) do
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through [:fetch_session, :protect_from_forgery]
      live_dashboard "/dashboard", metrics: PayrollWeb.Telemetry
    end
  end
end
