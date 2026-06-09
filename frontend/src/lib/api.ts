const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:4100/api/v1";
// ATS endpoints live on the same Phoenix host but under /api/ats/*
// (mounted via PayrollWeb.Router's `forward "/api/ats", ThnWeb.Router`).
// Derived from API_BASE by replacing the trailing /api/v1 segment.
const ATS_API_BASE = API_BASE.replace(/\/api\/v1\/?$/, "/api/ats");

// Turn `%{errors: %{phone: ["is already...", "..."]}}` into a single
// human sentence. Returns null if the shape doesn't match so the caller
// can fall through to other friendly-field lookups.
//   { phone: ["is already a member of this company"] }
//     → "Phone: is already a member of this company"
//   { phone: ["a"], email: ["b"] }
//     → "Phone: a • Email: b"
function flattenChangesetErrors(maybeErrors: unknown): string | null {
  if (!maybeErrors || typeof maybeErrors !== "object") return null;
  const entries = Object.entries(maybeErrors as Record<string, unknown>);
  if (entries.length === 0) return null;

  const parts: string[] = [];
  for (const [field, raw] of entries) {
    const msgs = Array.isArray(raw)
      ? raw.filter((m): m is string => typeof m === "string")
      : typeof raw === "string"
        ? [raw]
        : [];
    if (msgs.length === 0) continue;
    const label = field.charAt(0).toUpperCase() + field.slice(1);
    parts.push(`${label}: ${msgs.join(", ")}`);
  }

  return parts.length > 0 ? parts.join(" • ") : null;
}


const TOKEN_KEY = "payroll_token";
const COMPANY_KEY = "payroll_company_slug";
// ATS (THN) — minted by /api/v1/ats/sso-handoff when the user clicks
// the ModeToggle pill. Sent as Authorization: Bearer on /api/ats/*
// calls only; never on /api/v1/* calls. Cleared on sign-out.
const ATS_TOKEN_KEY = "ats_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(COMPANY_KEY);
  localStorage.removeItem(ATS_TOKEN_KEY);
}

export function getAtsToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(ATS_TOKEN_KEY);
}

export function setAtsToken(token: string) {
  localStorage.setItem(ATS_TOKEN_KEY, token);
}

export function clearAtsToken() {
  localStorage.removeItem(ATS_TOKEN_KEY);
}

export function getCompanySlug(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(COMPANY_KEY);
}

export function setCompanySlug(slug: string) {
  localStorage.setItem(COMPANY_KEY, slug);
}

type ApiOpts = {
  method?: string;
  body?: unknown;
  auth?: boolean;
};

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown> | string;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : String(body ?? "");
  }
}

export async function api<T = unknown>(
  path: string,
  { method = "GET", body, auth = true }: ApiOpts = {}
): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const headers: Record<string, string> = {};

  if (!isFormData) {
    headers["Content-Type"] = "application/json";
  }

  if (auth) {
    // ATS routes (Phoenix mounts /api/ats/* via ThnWeb.Router) need
    // the Guardian JWT minted by the SSO handoff. Payroll's
    // /api/v1/* routes still use the Phoenix.Token. The right token
    // is chosen by URL prefix.
    const isAtsPath = path.startsWith("/ats/") || path.startsWith("ats/");
    const token = isAtsPath ? getAtsToken() : getToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const slug = getCompanySlug();
    if (slug) headers["X-Company-Slug"] = slug;
  }

  // ATS endpoints get routed to ATS_API_BASE; leading "/ats" is the
  // route-group prefix the api client uses, distinct from the URL
  // path on the wire (which lives under /api/ats/*).
  const isAtsPath = path.startsWith("/ats/") || path.startsWith("ats/");
  const base = isAtsPath ? ATS_API_BASE : API_BASE;
  const effectivePath = isAtsPath ? path.replace(/^\/?ats\//, "/") : path;

  const res = await fetch(`${base}${effectivePath}`, {
    method,
    headers,
    body: !body ? undefined : isFormData ? (body as FormData) : JSON.stringify(body),
  });

  if (res.status === 401 && auth) {
    // Try to parse the body so we can tell apart "stale token / not signed
    // in" from "the admin deactivated your account while you were signed
    // in". The latter case ships a `error: "account_disabled"` payload so
    // the login page can surface a real explanation instead of looking
    // like a random session timeout. Added 2026-06-04.
    let kicked = false;
    try {
      const text = await res.clone().text();
      const parsed = JSON.parse(text);
      if (parsed && (parsed.error === "account_disabled" || parsed.kind === "account_disabled")) {
        if (typeof window !== "undefined") {
          sessionStorage.setItem(
            "payroll_signout_reason",
            typeof parsed.message === "string"
              ? parsed.message
              : "Your account is no longer active. Please contact your admin."
          );
        }
        kicked = true;
      }
    } catch {}

    clearToken();
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new Error(kicked ? "account_disabled" : "unauthorized");
  }

  if (!res.ok) {
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}

    // Prefer human-friendly fields when present. The backend uses three
    // shapes — `%{message: "..."}`, `%{error: "..."}`, or the Ecto
    // changeset shape `%{errors: %{field: ["msg1", "msg2"]}}`. The third
    // shape was previously falling through to JSON.stringify, which
    // surfaced raw `{"errors":{"phone":["is already linked..."]}}`
    // strings in UI alerts. Now we flatten it into a sentence.
    let friendly: string | null = null;
    if (parsed && typeof parsed === "object") {
      const obj = parsed as Record<string, unknown>;
      friendly =
        (typeof obj.message === "string" && obj.message) ||
        (typeof obj.error === "string" && obj.error) ||
        flattenChangesetErrors(obj.errors) ||
        null;
    }

    const msg =
      friendly ||
      (typeof parsed === "string" ? parsed : JSON.stringify(parsed));

    // ApiError keeps the parsed JSON body around so callers that care
    // about structured errors (e.g. {"kind":"pending_late_reviews", ...})
    // can branch on `body.kind` without re-parsing the message string.
    // Plain `e instanceof Error` checks still work.
    throw new ApiError(msg, res.status, parsed);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

// ----- typed helpers -----

export type User = {
  id: number;
  name: string;
  email: string;
  phone?: string;
  avatar_url?: string | null;
  // True when this user is a "kiosk device" — a dedicated phone left
  // at an entrance. On login the web app routes them to /kiosk-mode
  // (full-screen team check-in grid) instead of /dashboard. Backed
  // by users.kiosk_mode column (migration 20260601200000).
  kiosk_mode?: boolean;
};
export type Company = {
  id: number;
  name: string;
  slug: string;
  currency: string;
  country: string;
  // ISO weekdays (1=Mon..7=Sun) configured as non-working. Drives the
  // working-day count on the leave-apply form. Default [7] when the
  // field is missing in the response.
  weekly_off_days?: number[];
};

export type LoginResponse = {
  token: string;
  user: User;
  memberships: { role: string; company: Company }[];
};

export type Membership = { role: string; company: Company };
export type Me = {
  user: User;
  company: Company;
  role: string;
  memberships: Membership[];
};

export type Employee = {
  id: number;
  employee_code: string;
  date_of_joining: string;
  status: string;
  // Stable shift code from the shifts table. Used by the employees-list
  // team filter (morning/evening = Kitchen, tech = Tech, ops = Ops,
  // late_night = Kitchen cleanup). Widened from the original ("morning"
  // | "evening") because the company can now create arbitrary shifts.
  shift?: string;
  pan?: string | null;
  user?: User;
  department?: { id: number; name: string };
  designation?: { id: number; title: string };
  // HR fields added 2026-05-19. All nullable; UI renders "Not set" /
  // "Not on probation" when missing.
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  emergency_contact_relation?: string | null;
  probation_end_date?: string | null;
  // Doc kinds the admin marked "Not required for this employee" on
  // the verification-documents checklist. Used by the Documents
  // section on /admin/employees/[id] to hide rows + keep the
  // Submitted / Required counter accurate. Defaults to empty array.
  excluded_doc_kinds?: string[];
  // Saved state of the Exit Process checklist (SOP-01). Only
  // shown on the admin profile when status != "active". The
  // default template lives in the frontend; an empty `{}` from
  // the backend means "use the default, nothing's been ticked".
  exit_checklist?: ExitChecklist | Record<string, never>;
  // Per-employee toggle for the three off-payroll kitchen tools
  // (Amigo PayRoll / Task Manager / Recipe Calculator). Empty {}
  // = no tool enabled. Surfaced on /admin/employees/[id] only for
  // kitchen-dept employees whose designation isn't "Kitchen Support".
  // Persists via PUT /employees/:id with `tool_access` body field.
  tool_access?: Record<string, boolean>;
};

// ----- Exit checklist (SOP-01) -----
// Stored as a jsonb blob on `employees.exit_checklist`. Default
// template renders when the field is empty `{}`. PATCH /employees/:id
// with `{exit_checklist: ...}` to save changes. Added 2026-06-04.
export type ExitChecklistItem = {
  id: string;
  text: string;
  checked: boolean;
  // True when the admin marked this item "Not applicable for this
  // employee" (e.g. a kitchen team member won't have a laptop to
  // hand back at IT access removal). N/A items sort to the bottom
  // of their step, render with line-through styling, and DON'T
  // count toward the X / Y progress headline. Mirrors the
  // excluded_doc_kinds pattern on the verification documents
  // section. Added 2026-06-04.
  not_applicable?: boolean;
};
export type ExitChecklistStep = {
  id: string;
  title: string;
  items: ExitChecklistItem[];
  // True when the admin marked this entire step "Not Applicable for
  // this employee" (e.g. Step 2 Notice Period for a same-day exit
  // where the notice waiver was already negotiated). N/A steps
  // collapse, sink to the bottom of the checklist, and don't count
  // toward progress at all (neither the step itself nor its items).
  // Mirrors `ExitChecklistItem.not_applicable` at the step level.
  // Added 2026-06-04.
  not_applicable?: boolean;
};
export type ExitChecklist = {
  steps: ExitChecklistStep[];
};

export type Payslip = {
  id: number;
  pay_run_id: number;
  employee_id: number;
  gross: string;
  deductions: string;
  net: string;
  snapshot?: {
    period_start: string;
    period_end: string;
    standard_days?: string | number;
    leave_days?: string | number;
    lop_days?: string | number;
    paid_days?: string | number;
    components?: { code: string; label: string; kind: string; amount: string }[];
  };
  items?: { code: string; label: string; kind: string; amount: string }[];
  employee?: { id: number; employee_code: string };
};

export type LeaveRequest = {
  id: number;
  start_date: string;
  end_date: string;
  days: string;
  lop_days?: string | number | null;
  status: string;
  reason?: string;
  // Backend-computed: true iff the employee can self-withdraw this
  // leave right now. Accounts for status + same-day shift-start
  // cutoff. Drives the Withdraw button visibility on web + mobile.
  can_withdraw?: boolean;
  leave_type?: { id: number; name: string };
  employee?: { id: number; employee_code: string; name?: string | null };
};

export type LeaveType = {
  id: number;
  name: string;
  code: string;
  annual_quota?: string | null;
  monthly_quota?: string | null;
};

export type LeaveUsage = {
  id: number;
  name: string;
  code: string;
  annual_quota?: string | null;
  monthly_quota?: string | null;
  used_this_month: string;
  used_this_year?: string;
};
export type Holiday = { id: number; name: string; date: string };

// "Team" in the UI, "department" in the backend schema — same thing.
export type Department = {
  id: number;
  name: string;
  code?: string | null;
  active_member_count?: number;
};

export type DepartmentMember = {
  id: number;
  employee_code: string;
  shift: string | null;
  status: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  designation?: string | null;
};

export type DepartmentDetail = {
  id: number;
  name: string;
  code?: string | null;
  members: DepartmentMember[];
};

export type ReimbursementType = {
  id: number;
  name: string;
  code: string;
  active: boolean;
};

export type FinanceContact = {
  id: number;
  name: string;
  phone: string;
  active: boolean;
};

export type ClaimAttachment = {
  id: number;
  title: string;
  path: string;
  mime: string;
  size_bytes: number;
};

export type Claim = {
  id: number;
  category: string;
  reimbursement_type?: ReimbursementType | null;
  reimbursement_type_id?: number | null;
  amount: string;
  status: "pending" | "approved" | "paid" | "rejected" | string;
  description?: string;
  expense_date?: string | null;
  approved_at?: string | null;
  rejected_at?: string | null;
  paid_at?: string | null;
  reject_reason?: string | null;
  details?: Record<string, unknown> | null;
  shared_with_finance_at?: string | null;
  shared_with_finance_phones?: string[];
  attachments?: ClaimAttachment[];
  inserted_at: string;
  employee?: { id: number; employee_code: string; name?: string | null; email?: string | null };
};

export type ClaimSummaryBucket = { count: number; amount: string };
export type ClaimSummary = {
  pending: ClaimSummaryBucket;
  approved: ClaimSummaryBucket;
  paid: ClaimSummaryBucket;
  rejected: ClaimSummaryBucket;
};

export type EmployeeRollup = {
  employee_id: number;
  employee_code: string;
  employee_name: string | null;
  employee_email: string | null;
  total_count: number;
  total_amount: string | number;
  pending_count: number;
  pending_amount: string | number;
  approved_count: number;
  approved_amount: string | number;
  paid_count: number;
  paid_amount: string | number;
  rejected_count: number;
  rejected_amount: string | number;
  last_claim_at: string;
};

export type PayRun = {
  id: number;
  period_start: string;
  period_end: string;
  status: string;
  locked_at?: string;
  paid_at?: string;
};

export type PayComponent = {
  id?: number;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  amount: string | number;
  taxable?: boolean;
};

export type SalaryStructure = {
  id: number;
  employee_id: number;
  effective_from: string;
  ctc_annual: string;
  currency: string;
  components: PayComponent[];
};
