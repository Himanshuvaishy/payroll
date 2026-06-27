"use client";

import { useEffect, useMemo, useRef, useState, use } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  MapPin,
  Paperclip,
  Pencil,
  Plane,
  Sparkles,
  Smartphone,
  X,
} from "lucide-react";
import {
  api,
  ApiError,
  type Employee,
  type Payslip,
  type SalaryStructure,
  type PayComponent,
  type LeaveRequest,
  type LeaveUsage,
} from "@/lib/api";
import { LeavesSection } from "./leaves-section";
import { ExitChecklist as ExitChecklistSection } from "./exit-checklist";
import { DateRangeFilter } from "@/components/date-range-filter";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { type DateRange, rangeForPreset, formatIndianDate } from "@/lib/dates";
import { useAuth } from "@/lib/auth";

// Whitelist of values we'll honour from `?from=` on the detail-page
// URL — same shape as the list page's `?show=` param. Anything else
// falls back to the unfiltered list.
const VALID_BACK_FILTERS = ["active", "kitchen", "tech", "ops", "ex"] as const;

// Build the URL the "Back to employees" / "Back to list" link points
// to, preserving the filter the admin had set when they clicked into
// this employee (carried via ?from=ex on this page's URL).
function backHref(from: string | null): string {
  if (from && (VALID_BACK_FILTERS as readonly string[]).includes(from) && from !== "active") {
    return `/admin/employees?show=${from}`;
  }
  return "/admin/employees";
}

type AttendanceLog = {
  id: number;
  check_in_at: string;
  check_out_at: string | null;
  work_date: string;
  hours: number | null;
  check_in_selfie_url?: string | null;
  check_in_latitude?: number | null;
  check_in_longitude?: number | null;
  late_reason?: string | null;
  review_status?: string | null;
  // Mandatory reason captured when the employee tries to check out
  // before completing the 8-hour minimum. Null on on-time checkouts.
  early_checkout_reason?: string | null;
  early_checkout_hours?: number | null;
  // Admin-supplied reason when an owner force-closes attendance via
  // the /admin/attendance "🆘 Emergency checkout" button.
  emergency_checkout_reason?: string | null;
  // Wall-clock time admin clicked "Mark Present". For real selfie
  // check-ins this is ~equal to check_in_at; for admin-marked rows
  // (no selfie) this is the only honest time — check_in_at is a
  // 9:30 IST synthetic placeholder there.
  inserted_at?: string | null;
};

type LifetimeStats = {
  date_of_joining: string;
  // Trusted count: working_days − leaves − admin-marked absences.
  // Same default-to-worked logic as the employee's own dashboard,
  // so admin and employee see consistent numbers.
  total_days_worked: number;
  // Denominator + raw breakdown to render "15 / 17" and surface
  // app-usage gaps in the subtitle without making the headline
  // number look bad.
  working_days_since_joining?: number;
  days_checked_in?: number;
  total_days_absent?: number;
  total_half_days: number;
  total_leaves_taken: string;
  total_late_days: number;
  late_reasons: { date: string; reason: string }[];
  // Admin-marked absences — backs the Absent tile + expandable panel.
  // Cron-generated "Auto-marked:" rows are excluded from this list
  // (still counted in total_days_absent for the headline number).
  absences?: {
    date: string;
    reason: string | null;
    note: string | null;
    inserted_at: string;
  }[];
};

// Phase 5 — ATS hiring history. One row per application the candidate
// submitted. For hires that came through the Mark-as-Joined flow, the
// most recent row will have status="joined".
type HiringHistoryItem = {
  application_id: string;
  status: string;
  job_title: string | null;
  applied_at: string | null;
  joined_at: string | null;
  interview_count: number;
  payroll_employee_code: string | null;
};

type EmployeeDoc = {
  id: number;
  kind: string;       // "pan" | "aadhaar" | "bank" | "offer" | "salary" | "id_proof" | "other"
  title: string;      // original filename
  url: string;        // absolute /uploads/... URL
  mime: string;
  size_bytes: number;
  inserted_at: string;
};

// The shared `Employee` type in @/lib/api doesn't yet declare these
// six columns, but the backend stores them and the PATCH /employees/:id
// changeset casts them. We read/write them here, so widen `Employee`
// locally rather than touching the shared type. All optional + nullable
// to match how the API returns unset values. (Added 2026-06-25 when
// these became editable from this page.)
type EmployeeFull = Employee & {
  date_of_birth?: string | null;
  gender?: string | null;
  bank_account_last4?: string | null;
  ifsc?: string | null;
  aadhaar_last4?: string | null;
  manager_id?: number | null;
};

// Friendly labels for every document.kind value the backend accepts.
// Keep in sync with /documents/page.tsx KIND_LABELS so admin and
// employee see the same words. Falls back to raw `kind` if a new
// value appears that we haven't labelled yet.
// Required document types we expect each employee to upload. Mirrors
// SELECTABLE_KINDS in /documents/page.tsx — excludes "other" (catch-
// all, not a checklist item) and legacy id_proof / tech_cert. Used
// to compute the "Submitted = N | Remaining = M" hint on the
// Documents section header.
const REQUIRED_DOC_KINDS = [
  "pan",
  "aadhaar",
  "bank",
  "resume",
  "tenth",
  "twelfth",
  "degree",
  "internship",
  "ojt",
  "offer",
  "salary",
  "experience",
];

const DOC_KIND_LABEL: Record<string, string> = {
  pan: "PAN",
  aadhaar: "Aadhaar",
  bank: "Bank proof",
  offer: "Offer / Joining letter",
  salary: "Previous salary slip",
  id_proof: "ID proof",
  resume: "Resume",
  tenth: "10th cert",
  twelfth: "12th cert",
  degree: "Degree / Diploma",
  tech_cert: "Tech cert",
  internship: "Internship cert",
  ojt: "OJT cert",
  experience: "Experience letter(s)",
  other: "Other",
};

export default function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  // Read the filter the admin had set on /admin/employees when they
  // clicked into this employee, so the "Back" link returns them to
  // the same filtered list rather than the default "active" view.
  // See `detailHref` in /admin/employees/page.tsx — it stamps ?from=…
  // onto every View click when the filter isn't the default.
  const searchParams = useSearchParams();
  const backFrom = searchParams?.get("from") ?? null;
  const backUrl = backHref(backFrom);
  // Editing the exit checklist (and most other things on this page)
  // is owner/admin only. HR sees the page for read-only access; the
  // backend's Scope.admin? gate on PATCH /employees/:id enforces it
  // there too, but we hide affordances upfront so HR doesn't see
  // edit buttons that 403.
  const canEditExitChecklist = me?.role === "owner" || me?.role === "admin";
  // Owner / admin / HR may upload documents on behalf of an employee
  // from this page. Backend mirrors this (viewer? gate on POST
  // /documents?employee_id=N). Lets Om (hr) maintain everyone's file
  // without full admin. Per Himanshu 2026-06-17.
  const canManageDocs =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";
  // Owner / admin / HR can correct a wrong check-in / check-out time
  // or delete a mis-marked attendance row straight from the Recent
  // Attendance table. Backend mirrors this (Scope.viewer? on
  // PATCH /admin/attendance/logs/:id and the delete-mark route). Lets
  // the owner fix e.g. a wrong time without deleting + re-marking.
  // Per Himanshu 2026-06-25.
  const canEditAttendance =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";
  const [emp, setEmp] = useState<EmployeeFull | null>(null);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  // Recent attendance filter — defaults to "This month" so the admin
  // sees the current pay cycle. Today / Yesterday / Last month / FY /
  // All pills available + custom date inputs. Mirrors the same filter
  // pattern used on the employee-side /attendance page.
  const [attendanceRange, setAttendanceRange] = useState<DateRange>(rangeForPreset("month"));
  const [salary, setSalary] = useState<SalaryStructure | null>(null);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [leaveUsage, setLeaveUsage] = useState<LeaveUsage[]>([]);
  const [lifetime, setLifetime] = useState<LifetimeStats | null>(null);
  // Phase 5 ATS bridge — empty list = pre-ATS hire (tile hidden).
  const [hiringHistory, setHiringHistory] = useState<HiringHistoryItem[]>([]);
  // KYC documents uploaded by this employee (PAN, Aadhaar etc.).
  // Surfaced for admins via GET /documents?employee_id=N which is
  // already authorised for owner/admin roles. Lets Divya verify what
  // each employee has uploaded without making them screenshot it.
  const [docs, setDocs] = useState<EmployeeDoc[]>([]);
  const [expanded, setExpanded] = useState<"leaves" | "late" | "absent" | null>(null);
  // Document viewer modal — opens when admin taps a doc row. The
  // index lets Prev / Next cycle through everything the employee
  // has uploaded without closing + reopening.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // In-flight "Mark not required" / "Mark required" toggle so the
  // button can show "Saving…" and disable double-clicks.
  const [exemptBusy, setExemptBusy] = useState<string | null>(null);
  // HR/admin uploading a document on behalf of this employee from the
  // web. A single hidden <input> is reused for every row; uploadKind
  // remembers which doc kind the picked file is for.
  const docUploadRef = useRef<HTMLInputElement | null>(null);
  const [uploadKind, setUploadKind] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState<string | null>(null);
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalErr, setPersonalErr] = useState<string | null>(null);
  const [form, setForm] = useState<{
    name: string;
    email: string;
    phone: string;
    employee_code: string;
    date_of_joining: string;
    pan: string;
    status: string;
    department_name: string;
    designation_title: string;
    emergency_contact_name: string;
    emergency_contact_phone: string;
    emergency_contact_relation: string;
    probation_end_date: string;
    // Added 2026-06-25 — were stored + accepted by the changeset but
    // only editable in the DB until now. date_of_birth also powers the
    // daily birthday-greeting cron. manager_id is the reporting manager
    // (FK to another employee); "" in the form means "no manager" and
    // serialises to null in the PATCH body.
    date_of_birth: string;
    gender: string;
    bank_account_last4: string;
    ifsc: string;
    aadhaar_last4: string;
    manager_id: string;
  }>({
    name: "",
    email: "",
    phone: "",
    employee_code: "",
    date_of_joining: "",
    pan: "",
    status: "active",
    department_name: "",
    designation_title: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    emergency_contact_relation: "",
    probation_end_date: "",
    date_of_birth: "",
    gender: "",
    bank_account_last4: "",
    ifsc: "",
    aadhaar_last4: "",
    manager_id: "",
  });
  // Other employees in the company — backs the "Reporting manager"
  // dropdown in the edit form. Fetched once via api('/employees') (the
  // same list endpoint the employees-list page uses); the current
  // employee is filtered out of the options at render time so nobody
  // can be set as their own manager.
  const [allEmployees, setAllEmployees] = useState<EmployeeFull[]>([]);
  const [err, setErr] = useState<string | null>(null);

  function normalizeIndianPhone(raw: string): string {
    const v = (raw || "").trim().replace(/[\s\-()]/g, "");
    if (!v) return v;
    if (v.startsWith("+")) return v;
    if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
    if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
    if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
    return v;
  }

  function startEdit() {
    if (!emp) return;
    setForm({
      name: emp.user?.name || "",
      email: emp.user?.email || "",
      phone: emp.user?.phone || "",
      employee_code: emp.employee_code || "",
      date_of_joining: emp.date_of_joining || "",
      pan: emp.pan || "",
      status: emp.status || "active",
      department_name: emp.department?.name || "",
      designation_title: emp.designation?.title || "",
      emergency_contact_name: emp.emergency_contact_name || "",
      emergency_contact_phone: emp.emergency_contact_phone || "",
      emergency_contact_relation: emp.emergency_contact_relation || "",
      probation_end_date: emp.probation_end_date || "",
      date_of_birth: emp.date_of_birth || "",
      gender: emp.gender || "",
      bank_account_last4: emp.bank_account_last4 || "",
      ifsc: emp.ifsc || "",
      aadhaar_last4: emp.aadhaar_last4 || "",
      // manager_id is a number on the record; the <select> needs a
      // string. "" when unset → serialised back to null on save.
      manager_id: emp.manager_id != null ? String(emp.manager_id) : "",
    });
    setPersonalErr(null);
    setEditingPersonal(true);
  }

  async function savePersonal() {
    setSavingPersonal(true);
    setPersonalErr(null);
    try {
      const payload: Record<string, string | null> = {
        name: form.name.trim() || null,
        email: form.email.trim() || null,
        phone: form.phone.trim() ? normalizeIndianPhone(form.phone) : null,
        employee_code: form.employee_code.trim(),
        date_of_joining: form.date_of_joining,
        pan: form.pan.trim() || null,
        status: form.status,
        department_name: form.department_name.trim(),
        designation_title: form.designation_title.trim(),
        emergency_contact_name: form.emergency_contact_name.trim() || null,
        emergency_contact_phone: form.emergency_contact_phone.trim()
          ? normalizeIndianPhone(form.emergency_contact_phone)
          : null,
        emergency_contact_relation: form.emergency_contact_relation.trim() || null,
        probation_end_date: form.probation_end_date || null,
        // New editable fields (2026-06-25). Empty inputs send null so
        // the backend clears the column rather than storing "".
        date_of_birth: form.date_of_birth || null,
        gender: form.gender || null,
        bank_account_last4: form.bank_account_last4.trim() || null,
        ifsc: form.ifsc.trim().toUpperCase() || null,
        aadhaar_last4: form.aadhaar_last4.trim() || null,
        // Reporting manager FK. "" (the "— none —" option) → null.
        manager_id: form.manager_id || null,
      };
      const r = await api<{ data: EmployeeFull }>(`/employees/${id}`, {
        method: "PATCH",
        body: payload,
      });
      setEmp(r.data);
      setEditingPersonal(false);
    } catch (e) {
      setPersonalErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingPersonal(false);
    }
  }

  async function loadSalary() {
    try {
      const r = await api<{ data: SalaryStructure | null }>(`/employees/${id}/salary`);
      setSalary(r.data);
    } catch {
      setSalary(null);
    }
  }

  // Re-pull the attendance history after an inline edit / delete on the
  // Recent Attendance table so the corrected time + recomputed hours
  // show immediately without a full page reload.
  async function reloadLogs() {
    try {
      const r = await api<{ data: AttendanceLog[] }>(`/attendance/logs?employee_id=${id}`);
      setLogs(r.data);
    } catch {
      // leave the stale list in place on a transient failure
    }
  }

  useEffect(() => {
    void api<{ data: EmployeeFull }>(`/employees/${id}`)
      .then((r) => setEmp(r.data))
      .catch((e: Error) => setErr(e.message || "Could not load employee"));

    void api<{ data: Payslip[] }>(`/payslips?employee_id=${id}`)
      .then((r) => setPayslips(r.data))
      .catch(() => {});

    void api<{ data: AttendanceLog[] }>(`/attendance/logs?employee_id=${id}`)
      .then((r) => setLogs(r.data))
      .catch(() => {});

    void api<{ data: LeaveRequest[] }>(`/leave/requests?employee_id=${id}`)
      .then((r) => setLeaves(r.data))
      .catch(() => {});

    void api<{ data: LeaveUsage[] }>(`/leave/usage/${id}`)
      .then((r) => setLeaveUsage(r.data))
      .catch(() => {});

    // Fetch the rich profile bundle for lifetime stats (uses current month by default).
    void api<{ data: { lifetime: LifetimeStats } }>(`/employees/${id}/profile`)
      .then((r) => setLifetime(r.data.lifetime))
      .catch(() => setLifetime(null));

    // ATS hiring history (Phase 5). Returns empty list for pre-ATS hires.
    void api<{ data: HiringHistoryItem[] }>(`/employees/${id}/hiring-history`)
      .then((r) => setHiringHistory(r.data || []))
      .catch(() => setHiringHistory([]));

    // KYC documents (admin view) — backend allows ?employee_id=N for
    // owner/admin roles only.
    void api<{ data: EmployeeDoc[] }>(`/documents?employee_id=${id}`)
      .then((r) => setDocs(r.data))
      .catch(() => setDocs([]));

    // Company roster — populates the "Reporting manager" dropdown in
    // the edit form. Same list endpoint the employees-list page uses;
    // the current employee is filtered out at render time.
    void api<{ data: EmployeeFull[] }>(`/employees`)
      .then((r) => setAllEmployees(r.data || []))
      .catch(() => setAllEmployees([]));

    void loadSalary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (err) {
    return (
      <div className="space-y-4">
        <Link href={backUrl} className="inline-flex items-center gap-1 text-[13px] text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back to employees
        </Link>
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
          {err}
        </div>
      </div>
    );
  }

  if (!emp) return <EmployeeDetailSkeleton />;

  const fields: [string, string | undefined | null][] = [
    ["Full name", emp.user?.name],
    ["Email", emp.user?.email],
    ["Phone", emp.user?.phone],
    ["Employee code", emp.employee_code],
    ["Department", emp.department?.name],
    ["Designation", emp.designation?.title],
    ["Date of joining", emp.date_of_joining ? formatIndianDate(emp.date_of_joining) : undefined],
    // PAN is now collected via the Documents upload section (employee
    // uploads their PAN card image), so we drop it from the read-only
    // grid here too — duplication confused admins about the source of
    // truth (2026-06-03 feedback).
    ["Status", emp.status],
    [
      "Probation ends",
      emp.probation_end_date ? formatIndianDate(emp.probation_end_date) : undefined,
    ],
  ];

  // Emergency contact rendered as a separate sub-section below the
  // main grid so the three related fields (name, phone, relation)
  // visually cluster together rather than getting lost among the
  // other personal/employment fields.
  const emergencyFields: [string, string | undefined | null][] = [
    ["Contact name", emp.emergency_contact_name],
    ["Contact phone", emp.emergency_contact_phone],
    ["Relation", emp.emergency_contact_relation],
  ];

  return (
    /* Compact spacing pass 2026-06-04 per Himanshu — sections were
       sitting on 24-pt gaps with 24-pt padding, which on a long
       employee profile (Employment Summary → Exit Checklist →
       Personal → Documents → Attendance → Salary → Leaves →
       Payslips) made every screen feel half-empty. Tightened to
       16 pt outer + 16-20 pt section padding. Headers also moved
       to 12-pt below-rule. No content removed — purely density. */
    <div className="space-y-4">
      <div className="-mb-1">
        <Link href={backUrl} className="inline-flex items-center gap-1 text-[13px] text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back to employees
        </Link>
      </div>

      <PageHeader
        title={
          <span className="inline-flex items-baseline gap-3 flex-wrap">
            <span>{emp.user?.name || emp.employee_code}</span>
            {emp.date_of_joining && (
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                Joined {formatIndianDate(emp.date_of_joining)}
              </span>
            )}
            <ProbationBadge endDate={emp.probation_end_date} />
          </span>
        }
        subtitle={
          [emp.designation?.title, emp.department?.name, emp.employee_code]
            .filter(Boolean)
            .join(" · ") || emp.employee_code
        }
        right={
          <Link
            href={backUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back to list
          </Link>
        }
      />

      {/* KioskPinPanel removed — replaced by simpler Team Check-In flow
          at /admin/team-checkin (owner stays logged in, no PIN). The
          panel component is still defined below for now but no longer
          mounted; safe to delete in a later cleanup along with the
          kiosk_tokens / employee_pins tables. */}

      {/* Phase 5 ATS bridge — only renders for employees onboarded via
          the ATS Hire→Onboard handoff. Pre-ATS / manual hires get a
          null response from the endpoint and the section stays hidden. */}
      {hiringHistory.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Hiring history
            </h2>
            <a
              href={`/ats/employer/applicants/${hiringHistory[0].application_id}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View in ATS <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
            </a>
          </div>
          <ul className="space-y-2">
            {hiringHistory.map((h) => (
              <li
                key={h.application_id}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/40 p-3 text-xs"
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {h.job_title || "Job"}
                  </div>
                  <span
                    className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${
                      h.status === "joined"
                        ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {h.status === "joined" ? `Joined · ${h.payroll_employee_code || ""}` : h.status}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-slate-600 dark:text-slate-400">
                  {h.applied_at && (
                    <span>Applied {new Date(h.applied_at).toLocaleDateString()}</span>
                  )}
                  {h.interview_count > 0 && (
                    <span>{h.interview_count} interview{h.interview_count === 1 ? "" : "s"}</span>
                  )}
                  {h.joined_at && (
                    <span>Joined {new Date(h.joined_at).toLocaleDateString()}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {lifetime && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Employment Summary
            </h2>
            <span className="text-xs text-slate-500">
              Joined {formatIndianDate(lifetime.date_of_joining)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {(() => {
              // Build the same explanatory subtitle the employee
              // sees on their own dashboard, so admin and employee
              // never disagree on the headline number.
              const wd = Number(lifetime.working_days_since_joining ?? 0);
              const ci = Number(lifetime.days_checked_in ?? 0);
              const leaves = Number(lifetime.total_leaves_taken ?? 0);
              const absent = Number(lifetime.total_days_absent ?? 0);
              const subBits: string[] = [];
              if (ci > 0) subBits.push(`${ci} check-in${ci === 1 ? "" : "s"}`);
              if (leaves > 0) subBits.push(`${fmtDays(leaves)} leave${leaves === 1 ? "" : "s"}`);
              if (absent > 0) subBits.push(`${fmtDays(absent)} absent`);
              if (subBits.length === 0 && wd > 0) subBits.push("no leaves filed");
              // Round to 2 dp + drop trailing zeros so we don't show
              // "204.16666666666666 / 211" anymore (fmtDays handles
              // both whole numbers and half-day fractions cleanly).
              const value = wd > 0
                ? `${fmtDays(lifetime.total_days_worked)} / ${fmtDays(wd)}`
                : fmtDays(lifetime.total_days_worked);
              return (
                <Tile
                  label="Days worked"
                  value={value}
                  sub={subBits.join(" · ")}
                  tone="emerald"
                />
              );
            })()}
            <Tile
              label="Leaves taken"
              value={`${fmtDays(lifetime.total_leaves_taken)} days`}
              tone="indigo"
              onClick={
                leaves.length > 0
                  ? () => setExpanded(expanded === "leaves" ? null : "leaves")
                  : undefined
              }
              active={expanded === "leaves"}
            />
            <Tile
              label="Half-days"
              value={lifetime.total_half_days}
              tone="amber"
            />
            <Tile
              label="Late marks"
              value={lifetime.total_late_days}
              tone={lifetime.total_late_days > 0 ? "rose" : "slate"}
              onClick={
                lifetime.late_reasons.length > 0
                  ? () => setExpanded(expanded === "late" ? null : "late")
                  : undefined
              }
              active={expanded === "late"}
            />
            <Tile
              label="Absent"
              value={lifetime.total_days_absent ?? 0}
              tone={(lifetime.total_days_absent ?? 0) > 0 ? "rose" : "slate"}
              onClick={
                (lifetime.absences ?? []).length > 0
                  ? () => setExpanded(expanded === "absent" ? null : "absent")
                  : undefined
              }
              active={expanded === "absent"}
            />
          </div>

          {/* Expanded: Leaves taken details */}
          {expanded === "leaves" && leaves.length > 0 && (
            <div className="mt-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-800 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                  All leave records ({leaves.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setExpanded(null)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} /> Close
                </button>
              </div>
              <div className="-mx-4 overflow-x-auto px-4">
                <table className="w-full text-xs min-w-[640px]">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="pb-2 pr-3">Dates</th>
                      <th className="pb-2 pr-3">Type</th>
                      <th className="pb-2 pr-3 text-right">Days</th>
                      <th className="pb-2 pr-3">Status</th>
                      <th className="pb-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaves
                      .slice()
                      .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))
                      .map((l) => (
                        <tr key={l.id} className="border-b border-slate-200/60 align-top">
                          <td className="py-2 pr-3 font-mono text-sm text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatIndianDate(l.start_date)}
                            {l.start_date !== l.end_date ? ` → ${formatIndianDate(l.end_date)}` : ""}
                          </td>
                          <td className="py-2 pr-3">{l.leave_type?.name || "—"}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">
                            {/* fmtDays normalises mixed int / decimal output
                                from the backend — some rows come back as
                                `1`, others as `1.0` depending on the leave's
                                origin row type. fmtDays makes them all read
                                consistently ("1", "1.5", "0.5"). */}
                            {fmtDays(l.days)}
                          </td>
                          <td className="py-2 pr-3">
                            <StatusBadge status={l.status} />
                          </td>
                          <td className="py-2 text-slate-700 dark:text-slate-300">
                            {l.reason || (
                              <span className="text-slate-400 dark:text-slate-500 italic">no reason given</span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Expanded: Admin-marked absences details */}
          {expanded === "absent" && (lifetime.absences ?? []).length > 0 && (
            <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-800 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                  All absence records ({(lifetime.absences ?? []).length})
                </h3>
                <button
                  type="button"
                  onClick={() => setExpanded(null)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} /> Close
                </button>
              </div>
              <div className="-mx-4 overflow-x-auto px-4">
                <table className="w-full text-xs min-w-[480px]">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="pb-2 pr-3">Date</th>
                      <th className="pb-2 pr-3">Reason</th>
                      <th className="pb-2">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(lifetime.absences ?? []).map((a, i) => (
                      <tr key={i} className="border-b border-slate-200/60 align-top">
                        <td className="py-2 pr-3 font-mono text-sm text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatIndianDate(a.date)}
                        </td>
                        <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                          {a.reason || (
                            <span className="text-slate-400 dark:text-slate-500 italic">
                              no reason recorded
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-slate-500 dark:text-slate-400">
                          {a.note ? (
                            <span className="line-clamp-2">{a.note}</span>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Expanded: Late marks details */}
          {expanded === "late" && lifetime.late_reasons.length > 0 && (
            <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-800 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                  All late check-ins ({lifetime.late_reasons.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setExpanded(null)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} /> Close
                </button>
              </div>
              <div className="-mx-4 overflow-x-auto px-4">
                <table className="w-full text-xs min-w-[480px]">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="pb-2 pr-3">Date</th>
                      <th className="pb-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lifetime.late_reasons.map((lr, i) => (
                      <tr key={i} className="border-b border-slate-200/60 align-top">
                        <td className="py-2 pr-3 font-mono text-sm text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {formatIndianDate(lr.date)}
                        </td>
                        <td className="py-2 text-slate-700 dark:text-slate-300">{lr.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Collapsed inline preview: only if nothing is expanded */}
          {!expanded && lifetime.late_reasons.length > 0 && (
            <div className="mt-4">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-wide text-slate-500">
                  Recent late-coming reasons
                </span>
                {lifetime.late_reasons.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setExpanded("late")}
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-700"
                  >
                    View all {lifetime.late_reasons.length} →
                  </button>
                )}
              </div>
              <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                {lifetime.late_reasons.slice(0, 3).map((lr, i) => (
                  <li key={i} className="flex items-center justify-between border-b border-slate-200/60 pb-1 last:border-0">
                    <span className="font-mono text-slate-500">{formatIndianDate(lr.date)}</span>
                    <span className="ml-3 flex-1 truncate text-right">{lr.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Exit Checklist — only for ex-employees (status flipped from
          "active" to anything else). Sits between Employment Summary
          and Personal & Employment Detail so admin's eye lands on it
          right after seeing the summary tile. */}
      {emp && emp.status && emp.status !== "active" && (
        <ExitChecklistSection
          employeeId={emp.id}
          initial={emp.exit_checklist}
          canEdit={canEditExitChecklist}
        />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Personal &amp; Employment Detail
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Identity, contact, and employment status.
            </p>
          </div>
          {!editingPersonal && (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Pencil className="h-3.5 w-3.5" strokeWidth={2} /> Edit
            </button>
          )}
        </div>

        {editingPersonal ? (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <EditField
                label="Full name"
                value={form.name}
                onChange={(v) => setForm({ ...form, name: v })}
                placeholder="e.g. Priya Sharma"
              />
              <EditField
                label="Email"
                type="email"
                value={form.email}
                onChange={(v) => setForm({ ...form, email: v })}
                placeholder="name@company.com"
                hint="Used for sign-in + payslip delivery"
              />
              <EditField
                label="Phone"
                type="tel"
                value={form.phone}
                onChange={(v) => setForm({ ...form, phone: v })}
                placeholder="98XXXXXXXX or +91 98XXXXXXXX"
                hint="Indian 10-digit numbers auto-prefix with +91"
              />
              <EditField
                label="Employee code"
                value={form.employee_code}
                onChange={(v) => setForm({ ...form, employee_code: v })}
                placeholder="TSH-XXX"
              />
              <EditField
                label="Date of joining"
                type="date"
                value={form.date_of_joining}
                onChange={(v) => setForm({ ...form, date_of_joining: v })}
              />
              <EditField
                label="Probation ends"
                type="date"
                value={form.probation_end_date}
                onChange={(v) => setForm({ ...form, probation_end_date: v })}
                placeholder=""
                hint="Leave empty if not on probation. 90 days from joining is typical."
              />
              {/* Date of birth — also powers the daily birthday-greeting
                  cron (SMS + in-app + push). */}
              <EditField
                label="Date of birth"
                type="date"
                value={form.date_of_birth}
                onChange={(v) => setForm({ ...form, date_of_birth: v })}
                hint="Used for birthday greetings."
              />
              <div>
                <label className="text-xs font-medium text-slate-500">
                  Gender
                </label>
                <select
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">— Select —</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              {/* PAN field removed 2026-06-03 — employees now upload
                  their PAN card as a Document instead. Keeps a single
                  source of truth and avoids the "is the typed PAN or
                  the uploaded card correct?" disambiguation. */}
              <EditField
                label="Department"
                value={form.department_name}
                onChange={(v) => setForm({ ...form, department_name: v })}
                placeholder="e.g. Kitchen, Service, Tech"
                hint="Type any name — if new, it's created automatically"
              />
              <EditField
                label="Designation"
                value={form.designation_title}
                onChange={(v) => setForm({ ...form, designation_title: v })}
                placeholder="e.g. Chef, Server, Shift Head"
                hint="Type any title — if new, it's created automatically"
              />
              {/* Reporting manager — any OTHER employee in the company.
                  The current employee is filtered out so nobody can be
                  set as their own manager. "— none —" sends null. */}
              <div>
                <label className="text-xs font-medium text-slate-500">
                  Reporting manager
                </label>
                <select
                  value={form.manager_id}
                  onChange={(e) => setForm({ ...form, manager_id: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">— none —</option>
                  {allEmployees
                    .filter((m) => String(m.id) !== String(id))
                    .map((m) => {
                      const mName = m.user?.name || m.employee_code;
                      const mLabel =
                        m.user?.name && m.employee_code
                          ? `${m.user.name} (${m.employee_code})`
                          : mName;
                      return (
                        <option key={m.id} value={String(m.id)}>
                          {mLabel}
                        </option>
                      );
                    })}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500">
                  Status
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="resigned">Resigned</option>
                  <option value="terminated">Terminated</option>
                </select>
              </div>
            </div>

            {/* Bank & KYC sub-form — only the last 4 digits of the bank
                account + Aadhaar are stored (schema keeps no more), plus
                the IFSC. Same divider styling as the other sub-blocks.
                IFSC auto-uppercases on save. */}
            <div className="mt-6 border-t border-slate-200 dark:border-slate-800 pt-5">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Bank &amp; KYC
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    Bank account (last 4)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={form.bank_account_last4}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        bank_account_last4: e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 4),
                      })
                    }
                    placeholder="1234"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="mt-1 block text-xs text-slate-500">
                    Last 4 digits only — that&apos;s all we store.
                  </span>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    IFSC
                  </label>
                  <input
                    type="text"
                    value={form.ifsc}
                    onChange={(e) =>
                      setForm({ ...form, ifsc: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g. HDFC0001234"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] uppercase text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    Aadhaar (last 4)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={form.aadhaar_last4}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        aadhaar_last4: e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 4),
                      })
                    }
                    placeholder="1234"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="mt-1 block text-xs text-slate-500">
                    Last 4 digits only.
                  </span>
                </div>
              </div>
            </div>

            {/* Emergency contact sub-form — visually separated by a
                header + thin divider so admin sees it as a distinct
                "next-of-kin" block instead of more identity fields. */}
            <div className="mt-6 border-t border-slate-200 dark:border-slate-800 pt-5">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Emergency contact
              </h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <EditField
                  label="Contact name"
                  value={form.emergency_contact_name}
                  onChange={(v) => setForm({ ...form, emergency_contact_name: v })}
                  placeholder="e.g. Rekha Kumar"
                />
                <EditField
                  label="Contact phone"
                  type="tel"
                  value={form.emergency_contact_phone}
                  onChange={(v) => setForm({ ...form, emergency_contact_phone: v })}
                  placeholder="98XXXXXXXX"
                  hint="Indian 10-digit numbers auto-prefix with +91"
                />
                <div>
                  <label className="text-xs font-medium text-slate-500">
                    Relation
                  </label>
                  <select
                    value={form.emergency_contact_relation}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        emergency_contact_relation: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">— Select —</option>
                    <option value="spouse">Spouse</option>
                    <option value="parent">Parent</option>
                    <option value="sibling">Sibling</option>
                    <option value="child">Child</option>
                    <option value="friend">Friend</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
            </div>

            {personalErr && (
              <div className="mt-4 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {personalErr}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingPersonal(false);
                  setPersonalErr(null);
                }}
                disabled={savingPersonal}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={savePersonal}
                disabled={savingPersonal}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
              >
                {savingPersonal ? "Saving…" : "Save changes"}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Compact read-view 2026-06-03: 3-column grid + tight
                vertical rhythm so the 9 fields fit in ~3 rows instead
                of taking 5 rows of stacked label/value pairs (admin
                feedback: "personal section taking too much space"). */}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-xs uppercase tracking-wide text-slate-500">
                    {k}
                  </dt>
                  <dd className="text-[13px] text-slate-900 dark:text-slate-100 truncate">
                    {v || "—"}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Emergency contact — read view. Shown even when empty so
                admin notices the gap and uses the Edit button to fill
                it in. Same divider styling as the edit form. */}
            <div className="mt-4 border-t border-slate-200 dark:border-slate-800 pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Emergency contact
              </h3>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-3">
                {emergencyFields.map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs uppercase tracking-wide text-slate-500">
                      {k}
                    </dt>
                    <dd className="text-[13px] text-slate-900 dark:text-slate-100 truncate">
                      {v || <span className="text-slate-400 dark:text-slate-500">Not set</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </>
        )}
      </section>

      {/* Verification documents checklist — one row per REQUIRED_DOC_KINDS
          entry, plus extras for any uploaded "other" / legacy kinds.
          Each row is in one of THREE states:
            uploaded  → file metadata + View (opens modal) + Delete
            missing   → N/A + "Mark not required" toggle
            exempted  → "Not required" badge + "Mark required" toggle
          The header counter respects exemptions so "Submitted X /
          Required Y · Exempt Z" stays accurate. */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        {(() => {
          const excluded = emp?.excluded_doc_kinds ?? [];
          const requiredKinds = REQUIRED_DOC_KINDS.filter(
            (k) => !excluded.includes(k),
          );
          const docByKind = new Map<string, EmployeeDoc>();
          for (const d of docs) docByKind.set(d.kind, d);
          const submitted = requiredKinds.filter((k) => docByKind.has(k)).length;
          const remaining = requiredKinds.length - submitted;

          // Row order (2026-06-04 per admin feedback): all uploaded
          // rows on top first, then "Not uploaded" placeholders, then
          // exempted rows, then any extra non-required uploads. Within
          // each group we preserve REQUIRED_DOC_KINDS canonical order
          // so PAN comes before Aadhaar etc.
          type Row =
            | { type: "uploaded"; kind: string; doc: EmployeeDoc }
            | { type: "missing"; kind: string }
            | { type: "exempted"; kind: string }
            | { type: "extra"; doc: EmployeeDoc };
          const uploadedRows: Row[] = [];
          const missingRows: Row[] = [];
          const exemptedRows: Row[] = [];
          for (const k of REQUIRED_DOC_KINDS) {
            if (excluded.includes(k)) {
              exemptedRows.push({ type: "exempted", kind: k });
            } else if (docByKind.has(k)) {
              uploadedRows.push({
                type: "uploaded",
                kind: k,
                doc: docByKind.get(k)!,
              });
            } else {
              missingRows.push({ type: "missing", kind: k });
            }
          }
          // Uploaded docs whose kind isn't in REQUIRED_DOC_KINDS
          // (e.g. "other", legacy "id_proof"). Show at the very
          // bottom under the exempted group so admin can still
          // View/Delete them.
          const extraRows: Row[] = [];
          for (const d of docs) {
            if (!REQUIRED_DOC_KINDS.includes(d.kind)) {
              extraRows.push({ type: "extra", doc: d });
            }
          }
          const rows: Row[] = [
            ...uploadedRows,
            ...extraRows,
            ...missingRows,
            ...exemptedRows,
          ];

          // Flat list of viewable docs (uploaded + extras) — drives the
          // modal's Prev/Next navigation.
          const viewable: EmployeeDoc[] = rows
            .map((r) => (r.type === "uploaded" || r.type === "extra" ? r.doc : null))
            .filter((d): d is EmployeeDoc => d != null);

          async function toggleExempt(kind: string, exemptNow: boolean) {
            setExemptBusy(kind);
            try {
              const next = exemptNow
                ? [...excluded, kind]
                : excluded.filter((k) => k !== kind);
              const r = await api<{ data: EmployeeFull }>(`/employees/${id}`, {
                method: "PATCH",
                body: { excluded_doc_kinds: next },
              });
              setEmp(r.data);
            } catch (e) {
              await alert(e instanceof Error ? e.message : "Could not update");
            } finally {
              setExemptBusy(null);
            }
          }

          // HR/admin upload-on-behalf. POSTs multipart to
          // /documents?employee_id=N; the backend files it under this
          // employee. New row is prepended so it shows immediately.
          async function uploadDocForEmployee(file: File, kind: string) {
            setUploadBusy(kind);
            try {
              const fd = new FormData();
              fd.append("file", file);
              fd.append("kind", kind);
              const r = await api<{ data: EmployeeDoc }>(
                `/documents?employee_id=${id}`,
                { method: "POST", body: fd },
              );
              setDocs((prev) => [
                r.data,
                ...prev.filter((d) => d.id !== r.data.id),
              ]);
            } catch (e) {
              await alert(e instanceof Error ? e.message : "Upload failed");
            } finally {
              setUploadBusy(null);
              setUploadKind(null);
            }
          }

          return (
            <>
              {/* Shared hidden picker for HR/admin upload-on-behalf. */}
              <input
                ref={docUploadRef}
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.currentTarget.value = "";
                  if (f && uploadKind) void uploadDocForEmployee(f, uploadKind);
                }}
              />
              <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Documents — {requiredKinds.length}{" "}
                    <span className="text-xs font-normal normal-case text-slate-500 dark:text-slate-400">
                      (Submitted ={" "}
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        {submitted}
                      </span>
                      {" | "}
                      Remaining ={" "}
                      <span
                        className={`font-semibold ${
                          remaining === 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {remaining}
                      </span>
                      {excluded.length > 0 && (
                        <>
                          {" · "}Exempt ={" "}
                          <span className="font-semibold text-slate-500">
                            {excluded.length}
                          </span>
                        </>
                      )}
                      )
                    </span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Upload your documents here to maintain a centralized
                    record for verification and future reference.
                  </p>
                </div>
                <span className="text-xs text-slate-500">
                  {docs.length} on file
                </span>
              </div>

              <div className="overflow-x-auto -mx-4 px-4">
                <table className="w-full text-[13px] min-w-[640px]">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">File</th>
                      <th className="px-3 py-2 text-right">Size</th>
                      <th className="px-3 py-2">Uploaded</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const kind = row.type === "extra" ? row.doc.kind : row.kind;
                      const label =
                        DOC_KIND_LABEL[kind as keyof typeof DOC_KIND_LABEL] ||
                        kind;

                      // ─── Uploaded ──────────────────────────────────
                      if (row.type === "uploaded" || row.type === "extra") {
                        const d = row.doc;
                        const viewerIdx = viewable.findIndex(
                          (v) => v.id === d.id,
                        );
                        return (
                          <tr
                            key={`r-${kind}-${d.id}`}
                            className="border-b border-slate-100 dark:border-slate-800/60"
                          >
                            <td className="px-3 py-2">
                              <span className="rounded-md bg-indigo-100 dark:bg-indigo-950 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                                {label}
                              </span>
                            </td>
                            <td
                              className="px-3 py-2 max-w-[260px] truncate"
                              title={d.title}
                            >
                              {d.title}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-400">
                              {(() => {
                                const n = d.size_bytes;
                                if (n < 1024) return `${n} B`;
                                if (n < 1024 * 1024)
                                  return `${(n / 1024).toFixed(1)} KB`;
                                return `${(n / 1024 / 1024).toFixed(1)} MB`;
                              })()}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                              {formatIndianDate(d.inserted_at)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setViewerIndex(viewerIdx)}
                                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline mr-3"
                              >
                                View
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (
                                    !(await confirm({
                                      title: `Delete this ${kind.toUpperCase()} (${d.title})?`,
                                      body: "The employee will be notified by SMS / in-app to upload a valid replacement.",
                                      tone: "danger",
                                    }))
                                  )
                                    return;
                                  try {
                                    await api(`/documents/${d.id}`, {
                                      method: "DELETE",
                                    });
                                    setDocs((prev) =>
                                      prev.filter((x) => x.id !== d.id),
                                    );
                                  } catch (e) {
                                    await alert(
                                      e instanceof Error
                                        ? e.message
                                        : "Could not delete document",
                                    );
                                  }
                                }}
                                className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      }

                      // ─── Missing (N/A row with "Mark not required") ──
                      if (row.type === "missing") {
                        return (
                          <tr
                            key={`r-missing-${kind}-${idx}`}
                            className="border-b border-slate-100 dark:border-slate-800/60"
                          >
                            <td className="px-3 py-2">
                              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                                {label}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-400 dark:text-slate-500 italic">
                              N/A
                            </td>
                            <td className="px-3 py-2 text-right">
                              <span className="text-slate-400 dark:text-slate-600">
                                —
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <span className="rounded-md bg-rose-100 dark:bg-rose-950/60 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-rose-700 dark:text-rose-300">
                                Not uploaded
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {canManageDocs && (
                                <button
                                  type="button"
                                  disabled={uploadBusy === kind}
                                  onClick={() => {
                                    setUploadKind(kind);
                                    docUploadRef.current?.click();
                                  }}
                                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 mr-3"
                                  title="Upload this document on behalf of the employee."
                                >
                                  {uploadBusy === kind ? "Uploading…" : "Upload"}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={exemptBusy === kind}
                                onClick={() => toggleExempt(kind, true)}
                                className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline disabled:opacity-50"
                                title="Mark this doc as not required for this employee — removes it from the Required count."
                              >
                                {exemptBusy === kind
                                  ? "Saving…"
                                  : "Mark not required"}
                              </button>
                            </td>
                          </tr>
                        );
                      }

                      // ─── Exempted ─────────────────────────────────
                      return (
                        <tr
                          key={`r-exempt-${kind}-${idx}`}
                          className="border-b border-slate-100 dark:border-slate-800/60 opacity-70"
                        >
                          <td className="px-3 py-2">
                            <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              {label}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-400 dark:text-slate-500 italic">
                            N/A
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span className="text-slate-400 dark:text-slate-600">
                              —
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                              Not required
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={exemptBusy === kind}
                              onClick={() => toggleExempt(kind, false)}
                              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
                            >
                              {exemptBusy === kind ? "Saving…" : "Mark required"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* In-app viewer modal — Prev / Close / Next */}
              {viewerIndex != null && viewable[viewerIndex] && (
                <DocumentViewerModal
                  doc={viewable[viewerIndex]}
                  index={viewerIndex}
                  total={viewable.length}
                  onClose={() => setViewerIndex(null)}
                  onPrev={
                    viewerIndex > 0
                      ? () => setViewerIndex(viewerIndex - 1)
                      : undefined
                  }
                  onNext={
                    viewerIndex < viewable.length - 1
                      ? () => setViewerIndex(viewerIndex + 1)
                      : undefined
                  }
                />
              )}
            </>
          );
        })()}
      </section>

      {/* Tool access — rendered for kitchen-team employees whose
          designation is NOT "Kitchen Support" (junior bucket has no
          tool access by policy — Himanshu 2026-06-09), PLUS any
          Kitchen Support employee whose tool_access map already has
          toggles in it. That second clause is the per-person
          exception path: seed the flags once in the DB (e.g. Hanif,
          TSH-009 — Himanshu 2026-06-11) and the section shows up for
          them without code changes, while the rest of Kitchen
          Support stays hidden. */}
      {emp.department?.name?.toLowerCase() === "kitchen" &&
        (emp.designation?.title?.toLowerCase() !== "kitchen support" ||
          Object.keys(emp.tool_access || {}).length > 0) && (
          <ToolAccessSection
            employeeId={emp.id}
            initial={emp.tool_access || {}}
          />
        )}

      {/* Recent attendance — hidden entirely when there's nothing to
          show. Previously rendered a card with "No attendance logs
          yet." which Divya found redundant for newer employees.
          Filter pills (Today / Yesterday / This month / Last month
          / FY / All) let admin narrow the table without paginating. */}
      {(logs.length > 0 || leaves.length > 0) && (
        <RecentAttendanceCard
          logs={logs}
          leaves={leaves}
          joiningDate={emp.date_of_joining}
          employeeStatus={emp.status}
          range={attendanceRange}
          onRangeChange={setAttendanceRange}
          employeeId={Number(id)}
          canEdit={canEditAttendance}
          onChanged={() => void reloadLogs()}
        />
      )}

      <SalarySection
        employeeId={Number(id)}
        salary={salary}
        onSaved={() => void loadSalary()}
      />

      <LeavesSection
        employeeId={emp.id}
        leaves={leaves}
        usage={leaveUsage}
        onChanged={() => {
          void api<{ data: LeaveRequest[] }>(`/leave/requests?employee_id=${id}`)
            .then((r) => setLeaves(r.data))
            .catch(() => {});
          // Also refresh balances so a leave-balance adjustment shows at once.
          void api<{ data: LeaveUsage[] }>(`/leave/usage/${id}`)
            .then((r) => setLeaveUsage(r.data))
            .catch(() => {});
        }}
      />

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Recent payslips
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Last few months as generated by Pay Runs.
            </p>
          </div>
          {payslips.length > 0 && (
            <span className="text-xs text-slate-500">{payslips.length} on file</span>
          )}
        </div>
        {payslips.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-[13px] text-slate-600 dark:text-slate-400">No payslips yet.</p>
            <p className="mt-0.5 text-xs text-slate-500">Generate one from Pay Runs.</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-4 px-4"><table className="w-full text-[13px] min-w-[520px]">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Period</th>
                <th className="px-3 py-2 text-right">Gross</th>
                <th className="px-3 py-2 text-right">Deductions</th>
                <th className="px-3 py-2 text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {payslips.map((p) => (
                <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="px-3 py-2 font-medium">
                    {formatIndianDate(p.snapshot?.period_start)} → {formatIndianDate(p.snapshot?.period_end)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    ₹{Number(p.gross).toLocaleString("en-IN")}
                  </td>
                  <td className="px-3 py-2 text-right">
                    ₹{Number(p.deductions).toLocaleString("en-IN")}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">
                    ₹{Number(p.net).toLocaleString("en-IN")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

    </div>
  );
}

// -------------------- Salary section --------------------

function SalarySection({
  employeeId,
  salary,
  onSaved,
}: {
  employeeId: number;
  salary: SalaryStructure | null;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);

  const totalEarnings =
    salary?.components
      .filter((c) => c.kind === "earning")
      .reduce((s, c) => s + Number(c.amount || 0), 0) ?? 0;
  const totalDeductions =
    salary?.components
      .filter((c) => c.kind === "deduction")
      .reduce((s, c) => s + Number(c.amount || 0), 0) ?? 0;
  const net = totalEarnings - totalDeductions;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Salary structure
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Monthly breakdown — used when generating payslips.
          </p>
        </div>
        <button
          onClick={() => setEditing(true)}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-medium text-white hover:bg-indigo-500"
        >
          {salary ? "Edit salary" : "Set salary"}
        </button>
      </div>

      {!salary ? (
        <p className="text-[13px] text-slate-600 dark:text-slate-400">
          No salary set yet. Click <span className="text-indigo-600 dark:text-indigo-400">Set salary</span> to define
          basic, HRA, deductions, etc.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Metric
              label="CTC (annual)"
              value={`₹${Number(salary.ctc_annual).toLocaleString("en-IN")}`}
            />
            <Metric label="Earnings (m)" value={`₹${totalEarnings.toLocaleString("en-IN")}`} />
            <Metric label="Deductions (m)" value={`₹${totalDeductions.toLocaleString("en-IN")}`} />
            <Metric
              label="Net (m)"
              value={`₹${net.toLocaleString("en-IN")}`}
              highlight
            />
          </div>

          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px] min-w-[480px]">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Component</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {salary.components.map((c, i) => (
                  <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-3 py-2 font-mono text-xs">{c.code}</td>
                    <td className="px-3 py-2">{c.label}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-medium uppercase tracking-wide ${
                          c.kind === "earning"
                            ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {c.kind}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      ₹{Number(c.amount).toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="text-xs text-slate-500">
            Effective from {formatIndianDate(salary.effective_from)}
          </div>
        </div>
      )}

      {editing && (
        <SalaryEditor
          employeeId={employeeId}
          initial={salary}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

function Metric({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div>
      <div className="text-xs text-slate-600 dark:text-slate-400">{label}</div>
      <div className={`mt-1 font-semibold ${highlight ? "text-indigo-700 dark:text-indigo-300" : "text-slate-900 dark:text-slate-100"}`}>
        {value}
      </div>
    </div>
  );
}

function EditField({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
      {hint && (
        <span className="mt-1 block text-xs text-slate-500">{hint}</span>
      )}
    </label>
  );
}

// Kiosk Mode PIN management panel. Sits under the page header so it's
// the first admin action visible. Set / reset / remove a 4-digit PIN
// the employee enters on the shared kiosk device. See backend
// Tool access — per-employee toggle for the three off-payroll
// kitchen tools (Amigo PayRoll / Task Manager / Recipe Calculator).
// Only kitchen-dept employees whose designation isn't "Kitchen
// Support" see this section. Each toggle PUTs to /employees/:id
// with `tool_access: { ...current, [key]: bool }`. Optimistic UI:
// flip the local state immediately, roll back if the server errors.
// Per Himanshu 2026-06-09.
const KITCHEN_TOOLS: Array<{
  key: string;
  label: string;
  icon: string;
  blurb: string;
  tone: "indigo" | "amber" | "emerald";
}> = [
  {
    key: "amigo_payroll",
    label: "Amigo PayRoll",
    icon: "P",
    blurb: "Attendance, payslips, leaves",
    tone: "indigo",
  },
  {
    key: "task_manager",
    label: "Task Manager",
    icon: "T",
    blurb: "Daily kitchen tasks + checklists",
    tone: "amber",
  },
  {
    key: "recipe_calculator",
    label: "Recipe Calculator",
    icon: "R",
    blurb: "Ingredient costing + recipe scaling",
    tone: "emerald",
  },
  {
    key: "operations_whatsapp_group",
    label: "Operations WhatsApp Group",
    icon: "W",
    blurb: "Kitchen ops coordination chat",
    tone: "emerald",
  },
];

function ToolAccessSection({
  employeeId,
  initial,
}: {
  employeeId: number;
  initial: Record<string, boolean>;
}) {
  const [access, setAccess] = useState<Record<string, boolean>>(initial);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(key: string) {
    const nextValue = !access[key];
    // Optimistic flip — feels instant. Roll back if the PUT errors.
    setAccess((prev) => ({ ...prev, [key]: nextValue }));
    setSavingKey(key);
    setError(null);

    const nextAccess = { ...access, [key]: nextValue };
    try {
      // Surgical endpoint — gated on viewer? (admin OR hr) so Om can flip
      // these toggles too. The catch-all PUT /employees/:id is admin-only.
      // Divya 2026-06-10.
      await api<{ data: Employee }>(`/employees/${employeeId}/tool-access`, {
        method: "PUT",
        body: { tool_access: nextAccess },
      });
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (e as Error).message;
      setError(msg || "Couldn't update tool access");
      // Roll back local state on failure.
      setAccess((prev) => ({ ...prev, [key]: !nextValue }));
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Tool access
        </h2>
        <span className="text-xs uppercase tracking-wide text-slate-500">
          Kitchen team
        </span>
      </div>
      <p className="text-xs text-slate-500 mb-4">
        Flip a switch to grant access to each tool. The employee will see the
        tool show up in their mobile app + web dashboard within seconds.
      </p>

      <ul className="space-y-2">
        {KITCHEN_TOOLS.map((tool) => {
          const enabled = !!access[tool.key];
          const saving = savingKey === tool.key;
          return (
            <li
              key={tool.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/40 p-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <ToolIconChip icon={tool.icon} tone={tool.tone} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                    {tool.label}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 truncate">
                    {tool.blurb}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggle(tool.key)}
                disabled={saving}
                aria-pressed={enabled}
                aria-label={`${enabled ? "Disable" : "Enable"} ${tool.label}`}
                className={`relative inline-flex h-7 w-12 shrink-0 rounded-full border transition disabled:opacity-50 ${
                  enabled
                    ? "border-emerald-400 bg-emerald-500"
                    : "border-slate-300 dark:border-slate-600 bg-slate-200 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    enabled ? "translate-x-6" : "translate-x-0.5"
                  }`}
                />
              </button>
            </li>
          );
        })}
      </ul>

      {error && (
        <div className="mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
    </section>
  );
}

function ToolIconChip({
  icon,
  tone,
}: {
  icon: string;
  tone: "indigo" | "amber" | "emerald";
}) {
  const palette: Record<string, string> = {
    indigo:
      "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800",
    amber:
      "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800",
    emerald:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
  };
  return (
    <div
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-lg font-bold ${palette[tone]}`}
    >
      {icon}
    </div>
  );
}

// PayrollWeb.AdminKioskController + Payroll.Kiosk.set_pin/3.
function KioskPinPanel({
  employeeId,
  employeeName,
}: {
  employeeId: number;
  employeeName: string;
}) {
  // Aliased to confirmDialog so it doesn't shadow the local `confirm`
  // PIN-confirmation field below.
  const { confirm: confirmDialog } = useDialog();
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!/^\d{4,6}$/.test(pin)) {
      setMsg({ kind: "err", text: "PIN must be 4–6 digits." });
      return;
    }
    if (pin !== confirm) {
      setMsg({ kind: "err", text: "PINs don't match." });
      return;
    }
    setBusy(true);
    try {
      await api(`/admin/employees/${employeeId}/pin`, {
        method: "PUT",
        body: { pin },
      });
      setMsg({ kind: "ok", text: `PIN set for ${employeeName}. They can now use the kiosk.` });
      setPin("");
      setConfirm("");
      setEditing(false);
    } catch (e) {
      setMsg({
        kind: "err",
        text: e instanceof Error ? e.message : "Could not set PIN",
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (
      !(await confirmDialog({
        title: `Remove kiosk PIN for ${employeeName}?`,
        body: "They won't be able to mark attendance from the shared kiosk until you set it again.",
        tone: "danger",
      }))
    ) {
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await api(`/admin/employees/${employeeId}/pin`, { method: "DELETE" });
      setMsg({ kind: "ok", text: "PIN removed." });
    } catch (e) {
      setMsg({
        kind: "err",
        text: e instanceof Error ? e.message : "Could not remove PIN",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <Smartphone className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
            Kiosk PIN
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Set a 4–6 digit PIN this employee enters on the shared kiosk
            device when marking attendance. See{" "}
            <Link href="/admin/kiosk" className="text-indigo-600 dark:text-indigo-400 hover:underline">
              Kiosk Mode setup
            </Link>
            .
          </p>
        </div>
        {!editing && (
          <div className="flex gap-2">
            <button
              onClick={() => {
                setEditing(true);
                setMsg(null);
              }}
              disabled={busy}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Set / reset PIN
            </button>
            <button
              onClick={remove}
              disabled={busy}
              className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
            >
              Remove
            </button>
          </div>
        )}
      </div>

      {editing && (
        <form onSubmit={save} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-600 dark:text-slate-400">
                New PIN
              </span>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d*"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono tracking-widest"
                autoFocus
                required
              />
              <span className="mt-0.5 block text-[10px] text-slate-500">
                4–6 digits only.
              </span>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-600 dark:text-slate-400">
                Confirm PIN
              </span>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d*"
                maxLength={6}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ""))}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono tracking-widest"
                required
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setPin("");
                setConfirm("");
                setMsg(null);
              }}
              disabled={busy}
              className="text-xs text-slate-600 dark:text-slate-400 hover:underline disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save PIN"}
            </button>
          </div>
        </form>
      )}

      {msg && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            msg.kind === "ok"
              ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200"
              : "border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200"
          }`}
        >
          {msg.text}
        </div>
      )}
    </section>
  );
}

// Format a day count for the lifetime tiles. Backend serialises
// Decimal as a string like "204.16666666666666" or "6.833333333333333";
// shown as-is the UI looks like a calculator threw up. fmtDays
// rounds to 2 dp, then strips trailing zeros so:
//   204.16666666666666 → "204.17"
//   6.833333333333333  → "6.83"
//   8                  → "8"
//   8.5                → "8.5"
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  // Integer fast path so we don't render "204" as "204.00".
  if (Number.isInteger(num)) return String(num);
  // Round to 2dp then drop trailing zeros (parseFloat does this for us).
  return String(parseFloat(num.toFixed(2)));
}

// Format a decimal-hours value as "8h 9m" (or just "9h" / "30m" when one
// component is zero). Used everywhere we display attendance hours so a
// shift of 8.16 hours reads as "8h 10m" instead of the harder-to-parse
// 8.16 — admins kept asking how many minutes 0.64 meant (2026-06-03).
function fmtDuration(decimalHours: number | string | null | undefined): string {
  if (decimalHours == null || decimalHours === "") return "—";
  const dec = Number(decimalHours);
  if (!Number.isFinite(dec) || dec <= 0) return "—";
  const totalMin = Math.round(dec * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function Tile({
  label,
  value,
  sub,
  tone,
  onClick,
  active,
}: {
  label: string;
  value: number | string;
  // Optional muted line under the value — used to explain the math
  // behind a ratio (e.g. "since DATE · 2 leaves") so a low raw
  // check-in count can't be misread as absenteeism.
  sub?: string;
  tone: "indigo" | "emerald" | "amber" | "rose" | "slate";
  onClick?: () => void;
  active?: boolean;
}) {
  // Dark tile backgrounds use solid X-950 (no /40 alpha) so the
  // saturation reads through the slate-800 container instead of
  // muddying into beige. Text bumped one stop lighter on dark too
  // so the value pops against the deeper fill.
  const palette =
    tone === "emerald"
      ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-200"
      : tone === "indigo"
        ? "border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-200"
        : tone === "amber"
          ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-200"
          : tone === "rose"
            ? "border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-200"
            : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300";

  const ring = active
    ? tone === "rose"
      ? "ring-2 ring-rose-400"
      : "ring-2 ring-indigo-400"
    : "";

  const interactive = onClick
    ? "cursor-pointer hover:brightness-95 transition relative"
    : "";

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[10px] uppercase tracking-wide opacity-80">{label}</div>
        {onClick && (
          <span aria-hidden className="text-[10px] opacity-60">
            {active ? "▾" : "▸"}
          </span>
        )}
      </div>
      {/* Value: dropped one font step (lg→base, xl→lg) per the
          compactness pass — five tiles of "27" sized at xl was
          eating vertical space without adding readability. */}
      <div className="mt-0.5 text-base sm:text-lg font-semibold">{value}</div>
      {sub && (
        <div className="mt-0.5 text-[10px] opacity-70 leading-tight">{sub}</div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`text-left rounded-xl border p-2.5 ${palette} ${ring} ${interactive}`}
      >
        {content}
      </button>
    );
  }

  return <div className={`rounded-xl border p-2.5 ${palette}`}>{content}</div>;
}

function StatusBadge({ status }: { status: string }) {
  const palette =
    status === "approved"
      ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
      : status === "pending"
        ? "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300"
        : status === "rejected"
          ? "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
          : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400";
  return (
    <span
      className={`rounded-md px-2 py-0.5 text-xs font-medium uppercase tracking-wide ${palette}`}
    >
      {status}
    </span>
  );
}

function SalaryEditor({
  employeeId,
  initial,
  onClose,
  onSaved,
}: {
  employeeId: number;
  initial: SalaryStructure | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [ctc, setCtc] = useState<string>(initial?.ctc_annual ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState<string>(
    initial?.effective_from ?? new Date().toISOString().slice(0, 10)
  );
  const [components, setComponents] = useState<PayComponent[]>(
    initial?.components ?? []
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function autofill() {
    if (!ctc || isNaN(Number(ctc))) {
      setErr("Enter a valid annual CTC first.");
      return;
    }
    setErr(null);
    try {
      const r = await api<{ data: PayComponent[] }>(`/salary/suggest?ctc=${ctc}`);
      setComponents(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load template");
    }
  }

  // Local, instant breakdown — mirrors the backend's suggest_components
  // formula. Used when admin types into the CTC field so they see the
  // numbers update live instead of having to click Autofill every time.
  function localBreakdown(ctcAnnual: number): PayComponent[] {
    if (!ctcAnnual || ctcAnnual < 0) return [];
    const monthly = Math.round(ctcAnnual / 12);
    const basic = Math.round(monthly * 0.5);
    const hra = Math.round(basic * 0.4);
    const special = monthly - basic - hra;
    const pfRaw = Math.round(basic * 0.12);
    const pf = pfRaw > 1800 ? 1800 : pfRaw;
    return [
      { code: "BASIC", label: "Basic", kind: "earning", amount: basic, taxable: true },
      { code: "HRA", label: "House Rent Allowance", kind: "earning", amount: hra, taxable: true },
      { code: "SPECIAL", label: "Special Allowance", kind: "earning", amount: special, taxable: true },
      { code: "PF", label: "Provident Fund (Employee)", kind: "deduction", amount: pf, taxable: false },
      { code: "PT", label: "Professional Tax", kind: "deduction", amount: 200, taxable: false },
    ];
  }

  // Debounce timer ref — shared by the CTC onChange handler so a fresh
  // keystroke cancels the pending recalc and we only fire once admin
  // stops typing for ~400ms.
  const recalcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /// Called from the CTC input's onChange. Always runs after admin
  /// actually edits the field — no mount-time false positives.
  function onCtcChange(raw: string) {
    setCtc(raw);
    const n = Number(raw);
    if (!n || isNaN(n)) return;
    if (recalcTimerRef.current) clearTimeout(recalcTimerRef.current);
    recalcTimerRef.current = setTimeout(() => {
      setComponents(localBreakdown(n));
    }, 400);
  }

  function updateComponent(i: number, patch: Partial<PayComponent>) {
    setComponents((prev) => prev.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  }

  function removeComponent(i: number) {
    setComponents((prev) => prev.filter((_, idx) => idx !== i));
  }

  function addComponent() {
    setComponents((prev) => [
      ...prev,
      { code: "CUSTOM", label: "", kind: "earning", amount: 0, taxable: true },
    ]);
  }

  // Live totals — surfaced at the bottom of the modal so admin can see
  // the breakdown adds up to the CTC they entered.
  const totals = (() => {
    const earnings = components
      .filter((c) => c.kind === "earning")
      .reduce((s, c) => s + Number(c.amount || 0), 0);
    const deductions = components
      .filter((c) => c.kind === "deduction")
      .reduce((s, c) => s + Number(c.amount || 0), 0);
    const netMonthly = earnings - deductions;
    const grossAnnual = earnings * 12;
    const ctcNum = Number(ctc) || 0;
    const diff = ctcNum - grossAnnual;
    return { earnings, deductions, netMonthly, grossAnnual, diff };
  })();

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await api(`/employees/${employeeId}/salary`, {
        method: "PUT",
        body: {
          effective_from: effectiveFrom,
          ctc_annual: Number(ctc),
          components: components.map((c) => ({
            code: c.code,
            label: c.label,
            kind: c.kind,
            amount: Number(c.amount),
            taxable: c.taxable ?? true,
          })),
        },
      });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-2 sm:p-8">
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-xl">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold tracking-tight">Salary structure</h3>
            <p className="text-xs text-slate-500">
              Define monthly earnings and deductions. Use Autofill for an Indian-style default.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600">
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block sm:col-span-2">
            <span className="text-xs font-medium text-slate-500">Annual CTC (₹) *</span>
            <input
              type="number"
              value={ctc}
              onChange={(e) => onCtcChange(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              placeholder="e.g. 600000"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Effective from *</span>
            <input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={autofill}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-500" strokeWidth={2} /> Autofill from CTC
          </button>
          <button
            type="button"
            onClick={addComponent}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            + Add component
          </button>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-[13px] min-w-[640px]">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Label</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-right">Amount (monthly)</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {components.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-xs text-slate-500">
                    No components yet. Use Autofill or add one manually.
                  </td>
                </tr>
              )}
              {components.map((c, i) => (
                <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="px-3 py-2">
                    <input
                      value={c.code}
                      onChange={(e) =>
                        updateComponent(i, { code: e.target.value.toUpperCase() })
                      }
                      className="w-24 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      value={c.label}
                      onChange={(e) => updateComponent(i, { label: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[13px] focus:border-indigo-500 focus:outline-none"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={c.kind}
                      onChange={(e) =>
                        updateComponent(i, {
                          kind: e.target.value as PayComponent["kind"],
                        })
                      }
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="earning">Earning</option>
                      <option value="deduction">Deduction</option>
                    </select>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <input
                      type="number"
                      value={c.amount}
                      onChange={(e) =>
                        updateComponent(i, { amount: Number(e.target.value) })
                      }
                      className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-right text-[13px] focus:border-indigo-500 focus:outline-none"
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => removeComponent(i)}
                      className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-700"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Live totals — helps admin verify the breakdown adds up to CTC */}
        <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div>
              <div className="text-slate-500">Gross monthly</div>
              <div className="mt-0.5 text-base font-semibold text-emerald-700 dark:text-emerald-300">
                ₹{totals.earnings.toLocaleString("en-IN")}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Deductions</div>
              <div className="mt-0.5 text-base font-semibold text-rose-700 dark:text-rose-300">
                ₹{totals.deductions.toLocaleString("en-IN")}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Net monthly</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                ₹{totals.netMonthly.toLocaleString("en-IN")}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Gross annual</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                ₹{totals.grossAnnual.toLocaleString("en-IN")}
              </div>
            </div>
          </div>
          {totals.diff !== 0 && Number(ctc) > 0 && (
            <div
              className={`mt-2 text-[11px] ${
                Math.abs(totals.diff) < 12
                  ? "text-slate-500"
                  : "text-amber-700 dark:text-amber-300"
              }`}
            >
              {Math.abs(totals.diff) < 12
                ? `± ₹${Math.abs(totals.diff)} rounding difference vs CTC — fine to save.`
                : `Gross annual is off from CTC by ₹${totals.diff.toLocaleString("en-IN")}. Click Autofill from CTC to re-balance.`}
            </div>
          )}
        </div>

        {err && (
          <div className="mt-4 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save salary"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Probation pill — renders next to the "Joined" badge on the admin
// employee profile header. Three states based on probation_end_date
// relative to today:
//   • null / past start → no pill at all (employee is confirmed)
//   • > 7 days remaining → emerald "Probation: 67 days left"
//   • 1–7 days remaining → amber "Probation: 4 days left · review soon"
//   • already passed but admin hasn't cleared → rose "Probation overdue
//     by 12 days · confirm or extend"
// Reminds Shashank/Divya to do the confirmation review before/after
// the date — they asked for this on 2026-05-19.
function ProbationBadge({ endDate }: { endDate?: string | null }) {
  if (!endDate) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  if (Number.isNaN(end.getTime())) return null;
  end.setHours(0, 0, 0, 0);
  const days = Math.round((end.getTime() - today.getTime()) / 86_400_000);

  let cls = "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300";
  let label = `Probation · ${days} day${days === 1 ? "" : "s"} left`;
  if (days < 0) {
    cls = "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300";
    label = `Probation overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  } else if (days <= 7) {
    cls = "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300";
    label = `Probation · ${days} day${days === 1 ? "" : "s"} left · review soon`;
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}
      title={`Probation ends on ${formatIndianDate(endDate)}`}
    >
      {label}
    </span>
  );
}

// Add N days to a YYYY-MM-DD date string, returning the new YYYY-MM-DD.
// Uses Date(year, monthIndex, day) so JS doesn't auto-shift across DST.
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

// True iff the given YYYY-MM-DD date falls on Sunday. The Salad House
// (and most clients) treat Sunday as the weekly off. If a company
// has a different weekly off later, plumb company.weekly_off_days
// through and replace this check.
function isWeeklyOff(iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).getDay() === 0; // 0 = Sunday
}

// Today's date in IST as YYYY-MM-DD. We avoid Date.toISOString() (UTC)
// because in late-evening IST it would roll the date forward and the
// table would show an "absent" row for tomorrow.
//
// Previously also added `now.getTimezoneOffset() * 60 * 1000` to the
// shift — but that cancels itself out for browsers actually in India
// (getTimezoneOffset() returns -330 there), so the function returned
// the UTC date instead of the IST one. Repro 2026-06-02: at 16:55 IST
// the page filtered today's check-in OUT of the recent attendance
// table because today was clamped to "yesterday" via this bug. Just
// add 5h30m to UTC and read the UTC components of the shifted
// timestamp — that's the true IST wall-clock date regardless of
// where the browser thinks it lives.
function todayIsoIst(): string {
  const now = new Date();
  const istMs = now.getTime() + (5 * 60 + 30) * 60 * 1000;
  const ist = new Date(istMs);
  const yy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

// Lower bound for the "All" preset — pick the oldest reference date we
// have (earliest log, earliest leave, or joining date). Falls back to
// 30 days ago if nothing is available so an empty roster still renders
// some history.
function earliestRelevantDate(
  logs: AttendanceLog[],
  leaves: LeaveRequest[],
  joiningDate: string | null | undefined,
): string {
  const dates: string[] = [];
  for (const l of logs) if (l.work_date) dates.push(l.work_date);
  for (const r of leaves) if (r.start_date) dates.push(r.start_date);
  if (joiningDate) dates.push(joiningDate);
  if (dates.length === 0) return addDays(todayIsoIst(), -30);
  return dates.reduce((min, d) => (d < min ? d : min));
}

// Recent attendance card — filtered table with date-range pills.
// Used on the admin employee profile page so Shashank/Divya can quickly
// flip between Today / Yesterday / This month / Last month / FY / All
// without paginating or scrolling through months of rows.
type DayEntry =
  | { type: "log"; date: string; log: AttendanceLog }
  | { type: "leave"; date: string; leave: LeaveRequest }
  | { type: "absent"; date: string };

function RecentAttendanceCard({
  logs,
  leaves,
  joiningDate,
  employeeStatus,
  range,
  onRangeChange,
  employeeId,
  canEdit,
  onChanged,
}: {
  logs: AttendanceLog[];
  leaves: LeaveRequest[];
  joiningDate: string | null | undefined;
  // "active" / "resigned" / "inactive" / "terminated". Drives the
  // "stop synthesizing absent rows after last activity" rule —
  // ex-employees aren't being tracked anymore.
  employeeStatus?: string | null;
  range: DateRange;
  onRangeChange: (r: DateRange) => void;
  employeeId: number;
  // Owner/admin/HR get inline Edit-timing + Delete actions per row.
  canEdit?: boolean;
  // Refetch callback after a successful edit / delete.
  onChanged?: () => void;
}) {
  // Inline attendance CRUD (owner/admin/HR). editTarget drives the
  // edit-timing modal; deletingDate disables a row while its delete
  // POST is in flight.
  const [editTarget, setEditTarget] = useState<AttendanceLog | null>(null);
  const [deletingDate, setDeletingDate] = useState<string | null>(null);

  async function deleteLog(log: AttendanceLog) {
    if (
      !window.confirm(
        `Delete the attendance record for ${formatIndianDate(log.work_date)}? This removes the row — the employee can re-mark if needed.`
      )
    )
      return;
    setDeletingDate(log.work_date);
    try {
      await api("/admin/attendance/delete-mark", {
        method: "POST",
        body: { employee_id: employeeId, date: log.work_date },
      });
      onChanged?.();
    } catch {
      window.alert("Couldn't delete the record. Please try again.");
    } finally {
      setDeletingDate(null);
    }
  }

  // Build a unified day-by-day list within the active range:
  //   - Days with a real attendance_log → "log" entry (existing UI)
  //   - Days inside an approved/pending leave → "leave" entry
  //   - Working days with NEITHER log NOR leave (joined-on or later,
  //     not weekly off, not in the future) → "absent" entry
  // Sundays + future dates are skipped — the table is about what an
  // employee owed the company on a workday, not the whole calendar.
  // Per Shashank 2026-06-02: admin wants to see gaps inline so the
  // recent-attendance table tells a complete story, not just the
  // happy-path check-ins.
  const filtered = useMemo<DayEntry[]>(() => {
    const fromDate = range.preset === "all" ? earliestRelevantDate(logs, leaves, joiningDate) : range.from;
    const toDateRaw = range.preset === "all" ? todayIsoIst() : range.to;
    if (!fromDate || !toDateRaw) return [];

    // Clamp upper bound to TODAY so we don't fill the rest of the
    // current month with synthetic absent rows for dates that haven't
    // happened yet. Also clamp lower bound to joining date.
    const today = todayIsoIst();
    // For ex-employees (status != "active"), don't synthesize absent
    // rows past their last known activity (latest log or latest
    // leave end date). Otherwise the table painted every working day
    // from resignation to today as ABSENT, which is nonsense — they're
    // not employed anymore, the cron isn't even running for them, and
    // those days never had an "expected" attendance. Real DB rows
    // still render (so existing real check-ins or admin-marked
    // absences from when they WERE active stay visible).
    // Added 2026-06-04 alongside the ex-employee block.
    const isExEmployee = !!employeeStatus && employeeStatus !== "active";
    let lastActivityDate: string | null = null;
    if (isExEmployee) {
      for (const l of logs) {
        if (l.work_date && (!lastActivityDate || l.work_date > lastActivityDate)) {
          lastActivityDate = l.work_date;
        }
      }
      for (const r of leaves) {
        const end = r.end_date || r.start_date;
        if (end && (!lastActivityDate || end > lastActivityDate)) lastActivityDate = end;
      }
    }
    const synthesisUpperBound = isExEmployee && lastActivityDate ? lastActivityDate : today;
    const toDate = toDateRaw > today ? today : toDateRaw;
    const lower = joiningDate && joiningDate > fromDate ? joiningDate : fromDate;
    if (lower > toDate) return [];

    const logByDate = new Map<string, AttendanceLog>();
    for (const l of logs) {
      if (l.work_date) logByDate.set(l.work_date, l);
    }

    // Pre-compute leave coverage map: any approved/pending leave for
    // this employee that touches [lower, toDate]. Each calendar day
    // gets at most one leave entry (we pick the first that covers it).
    const leaveByDate = new Map<string, LeaveRequest>();
    for (const r of leaves) {
      if (r.status !== "approved" && r.status !== "pending") continue;
      const start = r.start_date;
      const end = r.end_date || r.start_date;
      if (!start) continue;
      // Walk every date in [start, end] within our range
      let d = start > lower ? start : lower;
      while (d <= end && d <= toDate) {
        if (!leaveByDate.has(d)) leaveByDate.set(d, r);
        d = addDays(d, 1);
      }
    }

    const entries: DayEntry[] = [];
    let cursor = lower;
    while (cursor <= toDate) {
      const log = logByDate.get(cursor);
      if (log) {
        entries.push({ type: "log", date: cursor, log });
      } else if (leaveByDate.has(cursor)) {
        entries.push({ type: "leave", date: cursor, leave: leaveByDate.get(cursor)! });
      } else if (
        !isWeeklyOff(cursor) &&
        cursor !== today &&
        cursor <= synthesisUpperBound
      ) {
        // Working day with no record AND no leave AND NOT today AND
        // within our synthesis window → absent. For active employees
        // the window is [joining, today]; for ex-employees it's
        // [joining, last-activity-date] so we don't paint absent for
        // days they were no longer employed. Today is still in
        // progress so we don't paint everyone red before lunch —
        // same rule the personal dashboard applies (see
        // Payroll.Dashboard.today_counts_as_pending?/4). The day-
        // close cron at 23:59 IST inserts a real attendance_log row
        // with review_status="absent" overnight for active
        // employees — that surfaces as a "log" entry tomorrow.
        entries.push({ type: "absent", date: cursor });
      }
      cursor = addDays(cursor, 1);
    }

    // Newest first — matches the previous default ordering.
    return entries.sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [logs, leaves, joiningDate, range, employeeStatus]);

  const totalHours = filtered.reduce(
    (sum, e) => sum + (e.type === "log" ? Number(e.log.hours) || 0 : 0),
    0,
  );
  const counts = filtered.reduce(
    (acc, e) => {
      acc[e.type]++;
      return acc;
    },
    { log: 0, leave: 0, absent: 0 } as Record<DayEntry["type"], number>,
  );

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Recent attendance
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Filter by range to see check-in / check-out times and hours worked.
        </p>
        {employeeStatus && employeeStatus !== "active" && (
          // Tells the admin why the table stops earlier than today —
          // ex-employees aren't being tracked anymore, so we don't
          // paint absent rows past their last working day.
          <p className="mt-2 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
            This employee is <span className="font-medium uppercase">{employeeStatus}</span> — attendance shown ends at their last working day. No more rows accrue after that.
          </p>
        )}
      </div>

      <DateRangeFilter
        range={range}
        onChange={onRangeChange}
        presets={["today", "yesterday", "month", "lastMonth", "fy", "all"]}
        summary={`${fmtDuration(totalHours)} · ${counts.log} present · ${counts.leave} leave · ${counts.absent} absent`}
        className="mb-3"
      />

      {filtered.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {logs.length === 0
            ? "No attendance logs yet."
            : 'No attendance in this range. Pick a wider range or click "All".'}
        </p>
      ) : (
        <div className="overflow-x-auto -mx-4 px-4">
          <table className={`w-full text-[13px] ${canEdit ? "min-w-[860px]" : "min-w-[760px]"}`}>
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Selfie</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">In</th>
                <th className="px-3 py-2">Out</th>
                <th className="px-3 py-2 text-right">Hours</th>
                <th className="px-3 py-2">Location</th>
                <th className="px-3 py-2">Note</th>
                {canEdit && <th className="px-3 py-2 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => {
                if (entry.type === "absent") {
                  return (
                    <tr
                      key={`absent-${entry.date}`}
                      className="border-b border-slate-100 dark:border-slate-800/60 align-top bg-rose-50/40 dark:bg-rose-950/15"
                    >
                      <td className="px-3 py-2">
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-500 dark:text-rose-400">
                          <X className="h-4 w-4" strokeWidth={2} />
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                        {formatIndianDate(entry.date)}
                      </td>
                      <td className="px-3 py-2" colSpan={canEdit ? 6 : 5}>
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-rose-700 dark:text-rose-300"
                          title="No check-in, no leave filed — counted as absent."
                        >
                          Absent
                        </span>
                        <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                          No check-in, no leave filed.
                        </span>
                      </td>
                    </tr>
                  );
                }

                if (entry.type === "leave") {
                  const r = entry.leave;
                  const leaveTypeName =
                    (r.leave_type && r.leave_type.name) || "Leave";
                  const isPending = r.status === "pending";
                  return (
                    <tr
                      key={`leave-${entry.date}-${r.id}`}
                      className="border-b border-slate-100 dark:border-slate-800/60 align-top bg-indigo-50/40 dark:bg-indigo-950/15"
                    >
                      <td className="px-3 py-2">
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-950/60 text-indigo-500 dark:text-indigo-400">
                          <Plane className="h-4 w-4" strokeWidth={2} />
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                        {formatIndianDate(entry.date)}
                      </td>
                      <td className="px-3 py-2" colSpan={canEdit ? 6 : 5}>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium uppercase tracking-wide ${
                            isPending
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                          }`}
                          title={isPending ? "Leave request pending admin review" : "Approved leave"}
                        >
                          {isPending ? "Leave (pending)" : "On leave"}
                        </span>
                        <span className="ml-2 text-xs text-slate-600 dark:text-slate-400">
                          {leaveTypeName}
                          {r.reason ? <> · {r.reason.slice(0, 60)}{r.reason.length > 60 ? "…" : ""}</> : null}
                        </span>
                      </td>
                    </tr>
                  );
                }

                // type === "log" → split by review_status. Absent /
                // half-day logs get their own clean row treatment
                // (rose / amber) instead of the misleading "Admin-marked
                // · 9:30 AM" in the IN column with empty Out/Hours.
                // Real check-ins (approved / pending) fall through to
                // the existing rich row below.
                const l = entry.log;

                if (l.review_status === "absent") {
                  const isAuto =
                    typeof l.late_reason === "string" &&
                    l.late_reason.startsWith("Auto-marked");
                  return (
                    <tr
                      key={l.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 align-top bg-rose-50/40 dark:bg-rose-950/15"
                    >
                      <td className="px-3 py-2">
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-500 dark:text-rose-400">
                          <X className="h-4 w-4" strokeWidth={2} />
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                        {formatIndianDate(l.work_date)}
                      </td>
                      <td className="px-3 py-2" colSpan={canEdit ? 6 : 5}>
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-rose-700 dark:text-rose-300"
                          title={
                            isAuto
                              ? "Day-close cron at 23:59 IST recorded this absence — no one checked in and no leave was filed."
                              : "An admin clicked Absent on /admin/attendance for this date."
                          }
                        >
                          {isAuto ? "Auto-marked Absent" : "Admin marked Absent"}
                        </span>
                        {l.late_reason && !isAuto ? (
                          <span className="ml-2 text-xs text-slate-600 dark:text-slate-400">
                            {l.late_reason.length > 60
                              ? l.late_reason.slice(0, 60) + "…"
                              : l.late_reason}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                }

                // Half-day rows: only ADMIN-MARKED half-days (no real
                // check-in, so no times to show) get the collapsed
                // badge row. Someone who actually came in late and
                // tapped in/out falls through to the rich row below —
                // their real check-in, checkout, hours and map stay
                // visible, and the Note column carries the half-day
                // badge. Per Himanshu 2026-06-11.
                if (l.review_status === "half_day" && !l.check_in_selfie_url) {
                  return (
                    <tr
                      key={l.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 align-top bg-amber-50/40 dark:bg-amber-950/15"
                    >
                      <td className="px-3 py-2">
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-amber-100 dark:bg-amber-950/60 text-xs font-semibold text-amber-600 dark:text-amber-400">
                          ½
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700 dark:text-slate-300">
                        {formatIndianDate(l.work_date)}
                      </td>
                      <td className="px-3 py-2" colSpan={canEdit ? 6 : 5}>
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300"
                          title="Admin marked this day as half-day on /admin/attendance."
                        >
                          Admin marked Half-day
                        </span>
                        {l.late_reason ? (
                          <span className="ml-2 text-xs text-slate-600 dark:text-slate-400">
                            {l.late_reason.length > 60
                              ? l.late_reason.slice(0, 60) + "…"
                              : l.late_reason}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                }

                return (
                <tr
                  key={l.id}
                  className={`border-b border-slate-100 dark:border-slate-800/60 align-top ${
                    l.review_status === "half_day"
                      ? "bg-amber-50/40 dark:bg-amber-950/15"
                      : ""
                  }`}
                >
                  <td className="px-3 py-2">
                    {l.check_in_selfie_url ? (
                      <a
                        href={l.check_in_selfie_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open full size"
                      >
                        <img
                          src={l.check_in_selfie_url}
                          alt={`Selfie ${l.work_date}`}
                          className="h-9 w-9 rounded-md object-cover ring-1 ring-slate-200 dark:ring-slate-700"
                        />
                      </a>
                    ) : (
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-xs text-slate-400 dark:text-slate-500">
                        —
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-medium">{formatIndianDate(l.work_date)}</td>
                  <td className="px-3 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {/* Admin-marked rows (no selfie) use a synthetic
                        04:00 UTC = 09:30 IST check-in time as a
                        placeholder. Showing it as a real time misled
                        Divya into thinking Barjan checked in at 9:30
                        — so we surface "Admin-marked · 11:14 AM" using
                        the row's inserted_at (the real moment admin
                        clicked Present). Real check-ins always have a
                        selfie. */}
                    {l.check_in_selfie_url ? (
                      new Date(l.check_in_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    ) : l.late_reason &&
                      l.late_reason.startsWith("Auto-marked") ? (
                      // Cron-generated absence placeholder (no human
                      // touched it). Different from an admin-clicked
                      // Present/Half — labelled separately so the
                      // viewer doesn't think Divya manually marked
                      // someone absent when really the 23:59 day-close
                      // job did. Tone amber to convey "system noticed
                      // the gap" rather than slate (admin action).
                      <span
                        className="inline-flex items-center gap-1 rounded-md bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-300"
                        title="Day-close cron at 23:59 IST recorded this absence — no one checked in and no leave was filed."
                      >
                        <span className="uppercase tracking-wide font-semibold">
                          Auto-absent
                        </span>
                        {l.inserted_at && (
                          <span className="font-normal normal-case">
                            ·{" "}
                            {new Date(l.inserted_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        )}
                      </span>
                    ) : (
                      // No selfie + no auto-marked reason = a real
                      // admin clicked one of the status buttons on
                      // /admin/attendance (Present / Half / Absent).
                      <span
                        className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-400"
                        title="An admin clicked Present / Half / Absent for this date — no selfie check-in happened."
                      >
                        <span className="uppercase tracking-wide font-semibold">
                          Admin-marked
                        </span>
                        {l.inserted_at && (
                          <span className="font-normal normal-case">
                            ·{" "}
                            {new Date(l.inserted_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {l.check_out_at ? (
                      <>
                        {new Date(l.check_out_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        {l.early_checkout_reason && (
                          <span
                            className="ml-1 inline-flex rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300"
                            title={`Early checkout: ${l.early_checkout_reason}${typeof l.early_checkout_hours === "number" ? ` (worked ${l.early_checkout_hours.toFixed(1)}h)` : ""}`}
                          >
                            early
                          </span>
                        )}
                        {l.emergency_checkout_reason && (
                          <span
                            className="ml-1 inline-flex rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300"
                            title={`Closed by admin: ${l.emergency_checkout_reason}`}
                          >
                            admin
                          </span>
                        )}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtDuration(l.hours)}</td>
                  <td className="px-3 py-2">
                    {l.check_in_latitude != null && l.check_in_longitude != null ? (
                      <a
                        href={`https://www.google.com/maps?q=${l.check_in_latitude},${l.check_in_longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                        title={`${l.check_in_latitude.toFixed(5)}, ${l.check_in_longitude.toFixed(5)}`}
                      >
                        <MapPin className="h-3.5 w-3.5" strokeWidth={2} /> map
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
                    {/* Surface both the late check-in reason AND the
                        early-checkout reason in the same cell, stacked,
                        so the admin sees the full why-the-day-was-off
                        story in one column without expanding rows. */}
                    {l.review_status === "half_day" ||
                    l.late_reason ||
                    l.early_checkout_reason ||
                    l.emergency_checkout_reason ? (
                      <div className="flex flex-col gap-1">
                        {l.review_status === "half_day" && (
                          <span
                            className="inline-flex w-fit items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300"
                            title="Came in late — auto-marked half-day (3+ hours past shift start). Times shown are the real check-in / checkout."
                          >
                            ½ Half-day (late)
                          </span>
                        )}
                        {l.late_reason && (
                          <span title={l.late_reason}>
                            {l.review_status === "pending" && (
                              <span className="mr-1 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                                review
                              </span>
                            )}
                            {l.late_reason.length > 30
                              ? l.late_reason.slice(0, 30) + "…"
                              : l.late_reason}
                          </span>
                        )}
                        {l.early_checkout_reason && (
                          <span
                            title={`Early checkout: ${l.early_checkout_reason}${typeof l.early_checkout_hours === "number" ? ` (worked ${l.early_checkout_hours.toFixed(1)}h)` : ""}`}
                            className="text-amber-700 dark:text-amber-400"
                          >
                            <span className="mr-1 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">
                              early out
                            </span>
                            {l.early_checkout_reason.length > 30
                              ? l.early_checkout_reason.slice(0, 30) + "…"
                              : l.early_checkout_reason}
                          </span>
                        )}
                        {l.emergency_checkout_reason && (
                          <span
                            title={`Closed by admin: ${l.emergency_checkout_reason}`}
                            className="text-amber-700 dark:text-amber-400"
                          >
                            <span className="mr-1 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide">
                              admin closed
                            </span>
                            {l.emergency_checkout_reason.length > 30
                              ? l.emergency_checkout_reason.slice(0, 30) + "…"
                              : l.emergency_checkout_reason}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400 dark:text-slate-500">—</span>
                    )}
                  </td>
                  {canEdit && (
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <EditAttBtn onClick={() => setEditTarget(l)} />
                        <DeleteAttBtn
                          disabled={deletingDate === l.work_date}
                          onClick={() => deleteLog(l)}
                        />
                      </div>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && editTarget && (
        <EditAttendanceModal
          log={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => {
            setEditTarget(null);
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}

function EditAttBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
      title="Edit check-in / check-out time"
    >
      <Pencil className="h-3 w-3" strokeWidth={2} /> Edit
    </button>
  );
}

function DeleteAttBtn({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-2 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/40 disabled:opacity-50"
      title="Delete this attendance record"
    >
      <X className="h-3 w-3" strokeWidth={2} /> Delete
    </button>
  );
}

// Format a UTC ISO instant as an IST "HH:MM" string for a
// <input type="time">. Forced to Asia/Kolkata so it is correct even if
// the admin's device clock is not on IST.
function istHm(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

// Combine the row's IST work_date (YYYY-MM-DD) with an IST "HH:MM" time
// into a UTC ISO instant. The explicit +05:30 offset keeps this correct
// regardless of the admin's device timezone.
function istToIso(workDate: string, hm: string): string {
  return new Date(`${workDate}T${hm}:00+05:30`).toISOString();
}

// Owner/admin/HR edit of a single attendance row's check-in / check-out
// time. Date is pinned to the row's work_date (IST) — only the time of
// day is editable, so an edit can never move the row to another day.
function EditAttendanceModal({
  log,
  onClose,
  onSaved,
}: {
  log: AttendanceLog;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [checkIn, setCheckIn] = useState(istHm(log.check_in_at));
  const [checkOut, setCheckOut] = useState(istHm(log.check_out_at));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    if (!checkIn) {
      setErr("Check-in time is required.");
      return;
    }
    if (checkOut && checkOut <= checkIn) {
      setErr("Check-out must be after check-in.");
      return;
    }
    setBusy(true);
    try {
      await api(`/admin/attendance/logs/${log.id}`, {
        method: "PATCH",
        body: {
          check_in_at: istToIso(log.work_date, checkIn),
          check_out_at: checkOut ? istToIso(log.work_date, checkOut) : null,
        },
      });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update the times.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Edit attendance time
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {formatIndianDate(log.work_date)} — times are IST. Hours recompute
          automatically and the change applies everywhere (history, payroll).
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Check-in
            </span>
            <input
              type="time"
              value={checkIn}
              onChange={(e) => setCheckIn(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Check-out
            </span>
            <input
              type="time"
              value={checkOut}
              onChange={(e) => setCheckOut(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          Leave check-out blank to mark the day as still open (no checkout).
        </p>
        {err && (
          <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{err}</p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save time"}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Pulse skeleton shown while /employees/:id/profile is in flight.
 * Mirrors the live layout — page header + lifetime tile (4 stats) +
 * three section cards — so the page hydrates in place rather than
 * flashing blank → reflow.
 */
function EmployeeDetailSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-700" />
      <div className="flex items-start gap-3">
        <div className="hidden h-6 w-1.5 rounded-full bg-slate-200 dark:bg-slate-700 sm:block mt-1.5" />
        <div className="space-y-2">
          <div className="h-7 w-48 rounded bg-slate-200 dark:bg-slate-700" />
          <div className="h-4 w-72 rounded bg-slate-200 dark:bg-slate-700" />
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-700" />
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5"
            >
              <div className="h-3 w-16 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="mt-2 h-5 w-20 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="mt-1.5 h-3 w-24 rounded bg-slate-200 dark:bg-slate-700" />
            </div>
          ))}
        </div>
      </div>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="border-b border-slate-100 dark:border-slate-800/60 pb-3">
            <div className="h-4 w-40 rounded bg-slate-200 dark:bg-slate-700" />
            <div className="mt-2 h-3 w-56 rounded bg-slate-200 dark:bg-slate-700" />
          </div>
          <div className="mt-4 space-y-2">
            <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-700" />
            <div className="h-3 w-5/6 rounded bg-slate-200 dark:bg-slate-700" />
            <div className="h-3 w-2/3 rounded bg-slate-200 dark:bg-slate-700" />
          </div>
        </div>
      ))}
    </div>
  );
}

// In-app document viewer modal. Renders PDFs in an <iframe> and
// images via <img>; admin can step through every uploaded doc with
// Prev / Next without closing. Hosted under the same origin so
// authentication cookies work automatically — no extra CORS dance.
function DocumentViewerModal({
  doc,
  index,
  total,
  onClose,
  onPrev,
  onNext,
}: {
  doc: EmployeeDoc;
  index: number;
  total: number;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  // ESC closes, ← Prev / → Next mirror physical keys.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && onPrev) onPrev();
      else if (e.key === "ArrowRight" && onNext) onNext();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext]);

  const isImage = doc.mime?.startsWith("image/");
  const isPdf = doc.mime === "application/pdf";
  const label =
    DOC_KIND_LABEL[doc.kind as keyof typeof DOC_KIND_LABEL] || doc.kind;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative w-full max-w-4xl max-h-[90vh] rounded-xl bg-white dark:bg-slate-900 shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-indigo-100 dark:bg-indigo-950 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                {label}
              </span>
              <span className="text-xs text-slate-500">
                {index + 1} of {total}
              </span>
            </div>
            <div
              className="mt-1 text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate"
              title={doc.title}
            >
              {doc.title}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="shrink-0 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 h-8 w-8 flex items-center justify-center text-slate-500 hover:text-slate-700 dark:text-slate-400"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        {/* Body */}
        <div className="relative flex-1 bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
          {isImage ? (
            <img
              src={doc.url}
              alt={doc.title}
              className="max-w-full max-h-[70vh] object-contain"
            />
          ) : isPdf ? (
            <iframe
              src={doc.url}
              title={doc.title}
              className="w-full h-[70vh]"
            />
          ) : (
            <div className="p-8 text-center">
              <Paperclip className="mx-auto mb-2 h-8 w-8 text-slate-400" strokeWidth={2} />
              <p className="text-[13px] text-slate-600 dark:text-slate-300">
                Preview not available for {doc.mime || "this file type"}.
              </p>
              <a
                href={doc.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Open in new tab <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
              </a>
            </div>
          )}

          {/* Prev / Next nav buttons (only when available) */}
          {onPrev && (
            <button
              type="button"
              onClick={onPrev}
              aria-label="Previous"
              title="Previous (←)"
              className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/90 hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
          {onNext && (
            <button
              type="button"
              onClick={onNext}
              aria-label="Next"
              title="Next (→)"
              className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/90 hover:bg-white dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center"
            >
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>

        {/* Footer with the absolute URL + download link */}
        <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-2.5 flex items-center justify-between gap-3 text-xs text-slate-500">
          <div className="truncate" title={doc.url}>
            {doc.url}
          </div>
          <a
            href={doc.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Open <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
          </a>
        </div>
      </div>
    </div>
  );
}
