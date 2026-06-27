"use client";

import { FormEvent, Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Car,
  Calendar,
  UtensilsCrossed,
  Users,
  Fuel,
  Gauge,
  Hotel,
  MapPin,
  Stethoscope,
  Phone,
  ArrowLeftRight,
  ArrowRight,
  Send,
  Paperclip,
  Upload,
  Check,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import {
  api,
  ApiError,
  type Claim,
  type ClaimSummary,
  type EmployeeRollup,
  type ReimbursementType,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDialog } from "@/components/ui/dialog";
import { SortHeader, useTableSort } from "@/components/ui/table";
import { DateRangeFilter } from "@/components/date-range-filter";
import { type DateRange, rangeForPreset, formatIndianDate } from "@/lib/dates";

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

type View = "all" | "mine";

// Status filter for the admin "By employee" rollup. "all" shows the
// untouched rollup; any other value narrows rows + expanded claims.
type StatusFilter = "all" | "pending" | "approved" | "paid" | "rejected";

function countFor(r: EmployeeRollup, s: Exclude<StatusFilter, "all">): number {
  return {
    pending: r.pending_count,
    approved: r.approved_count,
    paid: r.paid_count,
    rejected: r.rejected_count,
  }[s];
}

function amountFor(r: EmployeeRollup, s: Exclude<StatusFilter, "all">): string | number {
  return {
    pending: r.pending_amount,
    approved: r.approved_amount,
    paid: r.paid_amount,
    rejected: r.rejected_amount,
  }[s];
}

// ---------------------------------------------------------------------
// Per-category sub-field configs.
// Keyed by the reimbursement type's `code` (the slug from the backend).
// Sub-field values are packed into a single `details` JSON object that
// gets sent alongside the claim. Backend stores it on claims.details
// jsonb so we can filter / report later without parsing description text.
// ---------------------------------------------------------------------

type SubField =
  | { kind: "select"; key: string; label: string; options: string[]; required?: boolean }
  | { kind: "text"; key: string; label: string; placeholder?: string; required?: boolean }
  | { kind: "number"; key: string; label: string; min?: number; required?: boolean }
  | { kind: "date"; key: string; label: string; required?: boolean }
  | { kind: "month"; key: string; label: string; required?: boolean }
  | { kind: "checkbox"; key: string; label: string }
  | { kind: "textarea"; key: string; label: string; placeholder?: string; required?: boolean };

const SUB_FIELDS: Record<string, SubField[]> = {
  food: [
    {
      kind: "select",
      key: "meal_type",
      label: "Meal type",
      options: ["Breakfast", "Lunch", "Snacks", "Dinner", "Event"],
      required: true,
    },
    { kind: "number", key: "people", label: "Number of people", min: 1 },
    { kind: "text", key: "restaurant", label: "Restaurant / vendor name" },
  ],
  travel: [
    {
      kind: "select",
      key: "mode",
      label: "Mode of travel",
      options: ["Cab", "Train", "Flight", "Bus", "Own vehicle"],
      required: true,
    },
    { kind: "text", key: "from", label: "From", placeholder: "e.g. Mumbai", required: true },
    { kind: "text", key: "to", label: "To", placeholder: "e.g. Pune", required: true },
    { kind: "date", key: "travel_date", label: "Travel date", required: true },
    { kind: "checkbox", key: "round_trip", label: "Round trip" },
  ],
  fuel: [
    {
      kind: "select",
      key: "vehicle_type",
      label: "Vehicle type",
      options: ["Own", "Company"],
      required: true,
    },
    { kind: "number", key: "distance_km", label: "Distance (km)", min: 0 },
    {
      kind: "select",
      key: "fuel_type",
      label: "Fuel type",
      options: ["Petrol", "Diesel", "CNG", "Electric"],
      required: true,
    },
  ],
  hotel: [
    { kind: "text", key: "city", label: "City", placeholder: "e.g. Bengaluru", required: true },
    { kind: "text", key: "hotel_name", label: "Hotel name", required: true },
    {
      kind: "select",
      key: "purpose",
      label: "Purpose",
      options: ["Client visit", "Training", "Offsite", "Other"],
      required: true,
    },
  ],
  medical: [
    {
      kind: "select",
      key: "nature",
      label: "Nature",
      options: ["Consultation", "Pharmacy", "Hospitalization", "Diagnostic"],
      required: true,
    },
    { kind: "text", key: "provider", label: "Provider / hospital name", required: true },
  ],
  telephone: [
    { kind: "month", key: "billing_month", label: "Billing month", required: true },
    {
      kind: "select",
      key: "provider",
      label: "Provider",
      options: ["Airtel", "Jio", "Vi (Vodafone-Idea)", "BSNL", "Other"],
      required: true,
    },
    {
      kind: "select",
      key: "plan",
      label: "Plan",
      options: ["Work line", "Personal used for work"],
      required: true,
    },
  ],
  other: [
    {
      kind: "textarea",
      key: "purpose",
      label: "Purpose — what was this for?",
      placeholder: "Explain in detail. This is required for the Other category.",
      required: true,
    },
  ],
};

// Pretty labels for rendering the saved details back to humans.
const SUB_FIELD_LABEL: Record<string, string> = Object.values(SUB_FIELDS)
  .flat()
  .reduce<Record<string, string>>((acc, f) => {
    acc[f.key] = f.label;
    return acc;
  }, {});

function formatDetailValue(key: string, val: unknown): string {
  if (val === true) return "Yes";
  if (val === false) return "No";
  if (val === null || val === undefined || val === "") return "";
  if (key === "travel_date" || key === "billing_month") return formatDate(String(val));
  return String(val);
}

// Tiny pill primitive shared across the category-specific layouts.
// Neutral by default; indigo only when a value needs the accent.
function Pill({
  tone = "slate",
  children,
}: {
  tone?: "slate" | "indigo" | "emerald" | "amber" | "rose";
  children: React.ReactNode;
}) {
  const palette = {
    slate: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300",
    indigo: "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300",
    emerald: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
    amber: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300",
    rose: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${palette}`}
    >
      {children}
    </span>
  );
}

// One-row container for the structured details. `flex flex-wrap` keeps
// everything on a single line on desktop and wraps gracefully on mobile.
function MetaLine({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
      {children}
    </div>
  );
}

// Render details with category-aware layout. Travel gets a "From → To"
// row, Food highlights the meal type, Hotel emphasises city + name, etc.
// Anything we don't have a layout for falls back to the generic key:value
// pill list so newly-added types still display reasonably.
function renderDetailsInline(
  details: Record<string, unknown> | null | undefined,
  typeCode?: string | null
) {
  if (!details) return null;
  const has = (k: string) =>
    details[k] !== null && details[k] !== undefined && details[k] !== "";
  if (!Object.keys(details).some((k) => has(k))) return null;

  switch (typeCode) {
    case "travel":
      return (
        <MetaLine>
          {has("from") && (
            <span className="rounded-md bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
              {String(details.from)}
            </span>
          )}
          {has("from") && has("to") && (
            <ArrowRight aria-hidden className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
          )}
          {has("to") && (
            <span className="rounded-md bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
              {String(details.to)}
            </span>
          )}
          {has("mode") && (
            <Pill tone="indigo">
              <Car className="h-3 w-3" strokeWidth={2} /> {String(details.mode)}
            </Pill>
          )}
          {has("travel_date") && (
            <Pill>
              <Calendar className="h-3 w-3" strokeWidth={2} /> {formatDate(String(details.travel_date))}
            </Pill>
          )}
          {has("round_trip") && (
            <Pill tone={details.round_trip ? "emerald" : "slate"}>
              {details.round_trip ? (
                <><ArrowLeftRight className="h-3 w-3" strokeWidth={2} /> Round trip</>
              ) : (
                <><ArrowRight className="h-3 w-3" strokeWidth={2} /> One way</>
              )}
            </Pill>
          )}
        </MetaLine>
      );

    case "food":
      return (
        <MetaLine>
          {has("meal_type") && (
            <Pill tone="indigo">
              <UtensilsCrossed className="h-3 w-3" strokeWidth={2} /> {String(details.meal_type)}
            </Pill>
          )}
          {has("people") && (
            <Pill>
              <Users className="h-3 w-3" strokeWidth={2} /> {String(details.people)} people
            </Pill>
          )}
          {has("restaurant") && (
            <span className="text-slate-500">@ {String(details.restaurant)}</span>
          )}
        </MetaLine>
      );

    case "fuel":
      return (
        <MetaLine>
          {has("vehicle_type") && (
            <Pill tone="indigo">
              <Car className="h-3 w-3" strokeWidth={2} /> {String(details.vehicle_type)} vehicle
            </Pill>
          )}
          {has("fuel_type") && (
            <Pill>
              <Fuel className="h-3 w-3" strokeWidth={2} /> {String(details.fuel_type)}
            </Pill>
          )}
          {has("distance_km") && (
            <Pill>
              <Gauge className="h-3 w-3" strokeWidth={2} /> {String(details.distance_km)} km
            </Pill>
          )}
        </MetaLine>
      );

    case "hotel":
      return (
        <MetaLine>
          {has("hotel_name") && (
            <Pill tone="indigo">
              <Hotel className="h-3 w-3" strokeWidth={2} /> {String(details.hotel_name)}
            </Pill>
          )}
          {has("city") && (
            <Pill>
              <MapPin className="h-3 w-3" strokeWidth={2} /> {String(details.city)}
            </Pill>
          )}
          {has("purpose") && <Pill>{String(details.purpose)}</Pill>}
        </MetaLine>
      );

    case "medical":
      return (
        <MetaLine>
          {has("nature") && (
            <Pill tone="indigo">
              <Stethoscope className="h-3 w-3" strokeWidth={2} /> {String(details.nature)}
            </Pill>
          )}
          {has("provider") && (
            <span className="text-slate-500">@ {String(details.provider)}</span>
          )}
        </MetaLine>
      );

    case "telephone":
      return (
        <MetaLine>
          {has("billing_month") && (
            <Pill tone="indigo">
              <Calendar className="h-3 w-3" strokeWidth={2} /> {formatDate(String(details.billing_month))}
            </Pill>
          )}
          {has("provider") && (
            <Pill>
              <Phone className="h-3 w-3" strokeWidth={2} /> {String(details.provider)}
            </Pill>
          )}
          {has("plan") && <Pill>{String(details.plan)}</Pill>}
        </MetaLine>
      );

    case "other":
      return has("purpose") ? (
        <div className="mt-1.5 rounded-md border-l-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs italic text-slate-500">
          “{String(details.purpose)}”
        </div>
      ) : null;

    default: {
      // Generic fallback for any future type that doesn't have a custom
      // layout yet — keep the key:value pill list so it still reads.
      const entries = Object.entries(details).filter(([, v]) => v !== null && v !== undefined && v !== "");
      return (
        <MetaLine>
          {entries.map(([k, v]) => (
            <span key={k}>
              <span className="font-medium text-slate-700 dark:text-slate-300">{SUB_FIELD_LABEL[k] || k}:</span>{" "}
              {formatDetailValue(k, v)}
            </span>
          ))}
        </MetaLine>
      );
    }
  }
}

const API_HOST = (process.env.NEXT_PUBLIC_API_BASE || "http://localhost:4100/api/v1")
  .replace(/\/api\/v1\/?$/, "");

function attachmentUrl(path: string) {
  if (!path) return "";
  if (/^https?:\/\//.test(path)) return path;
  return `${API_HOST}${path}`;
}

function inr(n: number | string | undefined | null) {
  const v = Number(n ?? 0);
  return v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function todayIso() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// Render ISO dates/datetimes as DD/MM/YYYY to match the rest of the app.
// `formatIndianDate` handles both "YYYY-MM-DD" and "YYYY-MM-DDTHH:MM:SS"
// since its regex anchors at the start of the string.
function formatDate(d?: string | null) {
  return formatIndianDate(d);
}

export default function ReimbursementsPage() {
  const { me } = useAuth();
  const { alert, confirm } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [items, setItems] = useState<Claim[]>([]);
  const [rollups, setRollups] = useState<EmployeeRollup[]>([]);
  const [summary, setSummary] = useState<ClaimSummary | null>(null);
  const [types, setTypes] = useState<ReimbursementType[]>([]);
  const [financeContactsCount, setFinanceContactsCount] = useState<number | null>(null);
  // Kept around so we can re-introduce a toggle later if needed; admins
  // are locked to "all" via the !isAdmin guard on every render that
  // touches it.
  const [view] = useState<View>(isAdmin ? "all" : "mine");
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  // Employee inline-edit. Only their own pending claims are editable;
  // once admin approves / rejects / pays, the row freezes (UI hides
  // the Edit button + backend rejects PATCH with already_actioned).
  const [editingId, setEditingId] = useState<number | null>(null);
  // Per-employee expanded state for the admin rollup view. Maps
  // employee_id -> their loaded claims (lazy-fetched on first expand).
  const [expanded, setExpanded] = useState<Record<number, Claim[] | "loading" | undefined>>(
    {}
  );

  async function loadClaims() {
    const qs = view === "mine" ? "?mine=true" : "";
    const r = await api<{ data: Claim[] }>(`/reimbursements${qs}`);
    setItems(r.data);
  }

  async function loadRollups() {
    const r = await api<{ data: EmployeeRollup[] }>(`/reimbursements/by-employee`);
    setRollups(r.data);
  }

  async function loadSummary() {
    const qs = view === "mine" || !isAdmin ? "?mine=true" : "";
    const r = await api<{ data: ClaimSummary }>(`/reimbursements/summary${qs}`);
    setSummary(r.data);
  }

  async function loadTypes() {
    const r = await api<{ data: ReimbursementType[] }>(`/reimbursement-types?active_only=true`);
    setTypes(r.data);
  }

  async function refresh() {
    if (isAdmin) {
      // Refresh rollup + summary + any currently-expanded employees.
      const expandedIds = Object.keys(expanded)
        .map(Number)
        .filter((id) => Array.isArray(expanded[id]));
      await Promise.all([
        loadRollups(),
        loadSummary(),
        ...expandedIds.map((id) => loadEmployeeClaims(id)),
      ]);
    } else {
      await Promise.all([loadClaims(), loadSummary()]);
    }
  }

  async function loadEmployeeClaims(employeeId: number) {
    setExpanded((s) => ({ ...s, [employeeId]: "loading" }));
    const r = await api<{ data: Claim[] }>(
      `/reimbursements?employee_id=${employeeId}`
    );
    setExpanded((s) => ({ ...s, [employeeId]: r.data }));
  }

  function toggleEmployee(employeeId: number) {
    setExpanded((s) => {
      if (s[employeeId] !== undefined) {
        const next = { ...s };
        delete next[employeeId];
        return next;
      }
      return { ...s, [employeeId]: "loading" };
    });
    if (expanded[employeeId] === undefined) {
      void loadEmployeeClaims(employeeId);
    }
  }

  useEffect(() => {
    if (!me) return;
    void loadTypes();

    if (!isAdmin) return;

    async function reloadContactsCount() {
      try {
        const r = await api<{ data: { id: number; active: boolean }[] }>(
          "/finance-contacts?active_only=true"
        );
        setFinanceContactsCount(r.data.length);
      } catch {
        setFinanceContactsCount(null);
      }
    }

    void reloadContactsCount();
    // Refetch when the tab regains focus — admin adding a contact in a
    // separate tab should clear this page's amber banner on return.
    const onFocus = () => void reloadContactsCount();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, isAdmin]);

  // Clear the red sidebar badge for admins the moment they land on this
  // page. The badge is per-user and only re-triggers when a NEW claim
  // arrives after this timestamp.
  useEffect(() => {
    if (!me || !isAdmin) return;
    void api("/approvals/seen", {
      method: "POST",
      body: { surface: "reimbursements" },
    })
      .then(() => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("approvals-updated"));
        }
      })
      .catch(() => {
        /* non-critical; badge will clear on next 30s poll */
      });
  }, [me, isAdmin]);

  useEffect(() => {
    if (!me) return;
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, me]);

  async function doAction(id: number, action: "approve" | "pay") {
    setBusyId(id);
    try {
      await api(`/reimbursements/${id}/${action}`, { method: "POST", body: {} });
      await refresh();
    } catch (e) {
      // A normal approve on a claim with no receipt comes back as
      // 422 { error: "bill_required" }. Offer the explicit override
      // instead of a dead-end error.
      if (
        action === "approve" &&
        e instanceof ApiError &&
        e.status === 422 &&
        typeof e.body === "object" &&
        (e.body as Record<string, unknown>).error === "bill_required"
      ) {
        setBusyId(null);
        await doForceApprove(id);
        return;
      }
      await alert(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  // Admin override: approve a claim that has no bill/receipt by sending
  // { force: true }, which skips the backend's bill_required check.
  // Always gated behind a confirm — clearing an unreceipted expense is
  // a deliberate call, not a one-click action.
  async function doForceApprove(id: number) {
    const ok = await confirm({
      title: "Approve without a bill?",
      body: "This claim has no receipt attached. Approving it skips the bill requirement. This can't be undone here.",
      confirmLabel: "Approve anyway",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!ok) return;
    setBusyId(id);
    try {
      await api(`/reimbursements/${id}/approve`, {
        method: "POST",
        body: { force: true },
      });
      await refresh();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Could not approve");
    } finally {
      setBusyId(null);
    }
  }

  async function doReject(id: number, reason: string) {
    setBusyId(id);
    try {
      await api(`/reimbursements/${id}/reject`, {
        method: "POST",
        body: { reason },
      });
      setRejectingId(null);
      await refresh();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Reject failed");
    } finally {
      setBusyId(null);
    }
  }

  async function doEdit(
    id: number,
    patch: {
      reimbursement_type_id: number | string;
      amount: string;
      expense_date: string;
      description: string;
      details: Record<string, unknown>;
    },
  ) {
    setBusyId(id);
    try {
      await api(`/reimbursements/${id}`, {
        method: "PATCH",
        body: patch,
      });
      setEditingId(null);
      await refresh();
    } catch (e) {
      // Backend freezes paid claims: 422 { error: "already_paid" }.
      // Surface a plain-language message and close the editor — there's
      // nothing the admin can change to make this PATCH succeed. Refresh
      // so the row reflects its real (paid) status.
      if (
        e instanceof ApiError &&
        e.status === 422 &&
        typeof e.body === "object" &&
        (e.body as Record<string, unknown>).error === "already_paid"
      ) {
        setEditingId(null);
        await alert(
          "This claim has already been paid, so it can no longer be edited.",
        );
        await refresh();
        return;
      }
      await alert(e instanceof Error ? e.message : "Could not save changes");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reimbursements"
        subtitle={
          isAdmin
            ? "Review and act on reimbursement claims submitted by employees."
            : "Submit organisational expenses you paid out of pocket. Attach receipts and we'll route them for approval."
        }
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {isAdmin && (
          <Link
            href="/admin/finance-contacts"
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Finance contacts
          </Link>
        )}
        {isAdmin && (
          <Link
            href="/admin/reimbursement-types"
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Manage types
          </Link>
        )}
        {/* Admins/owners are a pure management role here — no "My claims"
            toggle and no "New claim" button. They review what employees
            submit. If an owner ever needs to file a personal expense,
            they can do it via an employee account or we'll add it back
            behind a setting. */}
        {!isAdmin && (
          <button
            onClick={() => setShowForm((v) => !v)}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            {showForm ? "Cancel" : "New claim"}
          </button>
        )}
      </div>

      {isAdmin && financeContactsCount === 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-[13px] text-amber-800 dark:text-amber-300">
          <div className="font-medium">No finance contacts set up yet</div>
          <div className="mt-1 text-xs">
            When you approve a reimbursement we&apos;d auto-message your finance team on WhatsApp / SMS — but no contacts are configured.{" "}
            <Link
              href="/admin/finance-contacts"
              className="underline font-medium hover:text-amber-900 dark:hover:text-amber-200"
            >
              Add a contact →
            </Link>
          </div>
        </div>
      )}

      <SummaryCards summary={summary} />

      {!showForm && (
        <div className="text-xs">
          <a
            href="#past-requests"
            onClick={(e) => {
              e.preventDefault();
              document
                .getElementById("past-requests")
                ?.scrollIntoView({ behavior: "smooth" });
            }}
            className="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            View past requests
          </a>
        </div>
      )}

      {showForm && (
        <NewClaimForm
          types={types}
          onCreated={async () => {
            setShowForm(false);
            await refresh();
          }}
        />
      )}

      {isAdmin ? (
        <EmployeeRollupTable
          id="past-requests"
          rollups={rollups}
          expanded={expanded}
          onToggle={toggleEmployee}
          busyId={busyId}
          rejectingId={rejectingId}
          editingId={editingId}
          types={types}
          onApprove={(id) => doAction(id, "approve")}
          onForceApprove={doForceApprove}
          onPay={(id) => doAction(id, "pay")}
          onStartReject={(id) => setRejectingId(id)}
          onCancelReject={() => setRejectingId(null)}
          onReject={doReject}
          onStartEdit={(id) => setEditingId(id)}
          onCancelEdit={() => setEditingId(null)}
          onSaveEdit={doEdit}
        />
      ) : (
        <ClaimsTable
          id="past-requests"
          items={items}
          isAdmin={false}
          view={view}
          busyId={busyId}
          rejectingId={rejectingId}
          editingId={editingId}
          types={types}
          onApprove={(id) => doAction(id, "approve")}
          onPay={(id) => doAction(id, "pay")}
          onStartReject={(id) => setRejectingId(id)}
          onCancelReject={() => setRejectingId(null)}
          onReject={doReject}
          onStartEdit={(id) => setEditingId(id)}
          onCancelEdit={() => setEditingId(null)}
          onSaveEdit={doEdit}
        />
      )}
    </div>
  );
}

function SummaryCards({ summary }: { summary: ClaimSummary | null }) {
  const s = summary || {
    pending: { count: 0, amount: "0" },
    approved: { count: 0, amount: "0" },
    paid: { count: 0, amount: "0" },
    rejected: { count: 0, amount: "0" },
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatCard label="Pending" count={s.pending.count} amount={s.pending.amount} tone="amber" />
      <StatCard label="Approved" count={s.approved.count} amount={s.approved.amount} tone="emerald" />
      <StatCard label="Paid" count={s.paid.count} amount={s.paid.amount} tone="indigo" />
      <StatCard label="Rejected" count={s.rejected.count} amount={s.rejected.amount} tone="rose" />
    </div>
  );
}

function StatCard({
  label,
  count,
  amount,
  tone,
}: {
  label: string;
  count: number;
  amount: string | number;
  tone: "amber" | "emerald" | "indigo" | "rose";
}) {
  const dot = {
    amber: "bg-amber-500",
    emerald: "bg-emerald-500",
    indigo: "bg-indigo-500",
    rose: "bg-rose-500",
  }[tone];
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{count}</div>
      <div className="text-xs tabular-nums text-slate-500">₹{inr(amount)}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
      : status === "rejected"
        ? "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
        : status === "paid"
          ? "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
          : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300";
  return (
    <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${cls}`}>
      {status}
    </span>
  );
}

// Subtle audit chip shown on claims that have been auto-forwarded to
// the company's finance contacts on approval. Lets the admin see at a
// glance that the WhatsApp/SMS fan-out actually fired.
function ForwardedToFinanceStamp({ claim }: { claim: Claim }) {
  if (!claim.shared_with_finance_at) return null;
  const n = claim.shared_with_finance_phones?.length || 0;
  return (
    <div className="mt-1 inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
      <Send className="h-3 w-3" strokeWidth={2} /> Forwarded to finance{n > 1 ? ` (${n} contacts)` : ""} ·{" "}
      {formatDate(claim.shared_with_finance_at)}
    </div>
  );
}

function AttachmentChips({ atts }: { atts?: Claim["attachments"] }) {
  if (!atts || atts.length === 0)
    return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {atts.map((a) => (
        <a
          key={a.id}
          href={attachmentUrl(a.path)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          title={a.title}
        >
          <Paperclip className="h-3 w-3 shrink-0 text-slate-400" strokeWidth={2} />
          <span className="max-w-[140px] truncate">{a.title}</span>
        </a>
      ))}
    </div>
  );
}

function EmployeeRollupTable({
  id,
  rollups,
  expanded,
  onToggle,
  busyId,
  rejectingId,
  editingId,
  types,
  onApprove,
  onForceApprove,
  onPay,
  onStartReject,
  onCancelReject,
  onReject,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
}: {
  id?: string;
  rollups: EmployeeRollup[];
  expanded: Record<number, Claim[] | "loading" | undefined>;
  onToggle: (employeeId: number) => void;
  busyId: number | null;
  rejectingId: number | null;
  editingId?: number | null;
  types?: ReimbursementType[];
  onApprove: (id: number) => void;
  onForceApprove: (id: number) => void;
  onPay: (id: number) => void;
  onStartReject: (id: number) => void;
  onCancelReject: () => void;
  onReject: (id: number, reason: string) => void;
  onStartEdit?: (id: number) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (
    id: number,
    patch: {
      reimbursement_type_id: number | string;
      amount: string;
      expense_date: string;
      description: string;
      details: Record<string, unknown>;
    },
  ) => void;
}) {
  // Admin-side filters. Status narrows both the employee rows (hide
  // anyone with 0 claims in that bucket) and the expanded claim lists;
  // search matches employee name or code. Both are pure client-side —
  // the rollup payload already carries per-status counts/amounts.
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");

  const totals = useMemo(
    () => ({
      all: rollups.reduce((s, r) => s + r.total_count, 0),
      pending: rollups.reduce((s, r) => s + r.pending_count, 0),
      approved: rollups.reduce((s, r) => s + r.approved_count, 0),
      paid: rollups.reduce((s, r) => s + r.paid_count, 0),
      rejected: rollups.reduce((s, r) => s + r.rejected_count, 0),
    }),
    [rollups]
  );

  const visibleRollups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rollups.filter((r) => {
      if (statusFilter !== "all" && countFor(r, statusFilter) === 0) return false;
      if (!q) return true;
      return (
        (r.employee_name || "").toLowerCase().includes(q) ||
        (r.employee_code || "").toLowerCase().includes(q)
      );
    });
  }, [rollups, statusFilter, query]);

  // Sort the visible rollups. Count/amount accessors mirror the
  // shownCount/shownAmount the row renders (status-filter-aware) so the
  // sort order always matches the numbers on screen. Default: highest
  // total amount first — admins usually scan for the biggest spenders.
  const sort = useTableSort(
    visibleRollups,
    {
      name: (r) => r.employee_name ?? r.employee_code ?? "",
      count: (r) => (statusFilter === "all" ? r.total_count : countFor(r, statusFilter)),
      amount: (r) =>
        Number(statusFilter === "all" ? r.total_amount : amountFor(r, statusFilter)),
      last: (r) => r.last_claim_at ?? "",
    },
    { key: "amount", dir: "desc" }
  );

  const filterClaims = (claims: Claim[]) =>
    statusFilter === "all" ? claims : claims.filter((c) => c.status === statusFilter);

  return (
    <section id={id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">By employee</h2>
        <span className="text-xs text-slate-500">
          {visibleRollups.length === rollups.length
            ? `${rollups.length} employee(s)`
            : `${visibleRollups.length} of ${rollups.length} employee(s)`}
        </span>
      </div>

      {rollups.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(["all", "pending", "approved", "paid", "rejected"] as StatusFilter[]).map((s) => {
              const active = statusFilter === s;
              const palette: Record<StatusFilter, string> = {
                all: active
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
                pending: active
                  ? "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
                approved: active
                  ? "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
                paid: active
                  ? "border-indigo-300 bg-indigo-100 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
                rejected: active
                  ? "border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
              };
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition ${palette[s]}`}
                >
                  {s === "all" ? "All" : s} · {totals[s]}
                </button>
              );
            })}
          </div>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search employee…"
            className="ml-auto w-full sm:w-52 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}

      {rollups.length === 0 ? (
        <p className="text-[13px] text-slate-500">No claims submitted yet.</p>
      ) : visibleRollups.length === 0 ? (
        <p className="text-[13px] text-slate-500">
          No employees match this filter. Clear the search or click &quot;All&quot;.
        </p>
      ) : (
        <>
          {/* Desktop ≥md: table layout */}
          <div className="hidden md:block overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-6 px-3 py-2"></th>
                  <th className="px-3 py-2">
                    <SortHeader label="Employee" sortKey="name" state={sort} />
                  </th>
                  <th className="px-3 py-2">Breakdown</th>
                  <th className="px-3 py-2 text-right">
                    <SortHeader label="Total claims" sortKey="count" state={sort} align="right" />
                  </th>
                  <th className="px-3 py-2 text-right">
                    <SortHeader label="Total amount" sortKey="amount" state={sort} align="right" />
                  </th>
                  <th className="px-3 py-2 text-right">
                    <SortHeader label="Last claim" sortKey="last" state={sort} align="right" />
                  </th>
                </tr>
              </thead>
              <tbody>
                {sort.sorted.map((r) => {
                  const isOpen = expanded[r.employee_id] !== undefined;
                  const raw = expanded[r.employee_id];
                  const claims = Array.isArray(raw) ? filterClaims(raw) : raw;
                  const shownCount =
                    statusFilter === "all" ? r.total_count : countFor(r, statusFilter);
                  const shownAmount =
                    statusFilter === "all" ? r.total_amount : amountFor(r, statusFilter);
                  return (
                    <Fragment key={r.employee_id}>
                      <tr
                        className={`cursor-pointer border-b border-slate-100 dark:border-slate-800/60 transition hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                          isOpen ? "bg-slate-50 dark:bg-slate-800/40" : ""
                        }`}
                        onClick={() => onToggle(r.employee_id)}
                      >
                        <td className="px-3 py-2 text-slate-400">
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4" strokeWidth={2} />
                          ) : (
                            <ChevronRight className="h-4 w-4" strokeWidth={2} />
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{r.employee_name || "—"}</div>
                          <div className="font-mono text-xs text-slate-500">
                            {r.employee_code}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <RollupChips r={r} only={statusFilter} />
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{shownCount}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          ₹{inr(shownAmount)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-500">
                          {formatDate(r.last_claim_at)}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-50 dark:bg-slate-900/60">
                          <td colSpan={6} className="p-0">
                            <div className="border-l-2 border-indigo-300 dark:border-indigo-800 px-4 py-3">
                              {claims === "loading" ? (
                                <p className="text-xs text-slate-500">Loading claims…</p>
                              ) : !claims || claims.length === 0 ? (
                                <p className="text-xs text-slate-500">
                                  No claims to show.
                                </p>
                              ) : (
                                <ExpandedClaimsList
                                  claims={claims}
                                  busyId={busyId}
                                  rejectingId={rejectingId}
                                  editingId={editingId}
                                  types={types}
                                  onApprove={onApprove}
                                  onForceApprove={onForceApprove}
                                  onPay={onPay}
                                  onStartReject={onStartReject}
                                  onCancelReject={onCancelReject}
                                  onReject={onReject}
                                  onStartEdit={onStartEdit}
                                  onCancelEdit={onCancelEdit}
                                  onSaveEdit={onSaveEdit}
                                />
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile <md: card list — same data, vertical stack so it
              never forces horizontal scroll on a phone. */}
          <ul className="md:hidden space-y-2">
            {visibleRollups.map((r) => {
              const isOpen = expanded[r.employee_id] !== undefined;
              const raw = expanded[r.employee_id];
              const claims = Array.isArray(raw) ? filterClaims(raw) : raw;
              const shownCount =
                statusFilter === "all" ? r.total_count : countFor(r, statusFilter);
              const shownAmount =
                statusFilter === "all" ? r.total_amount : amountFor(r, statusFilter);
              return (
                <li
                  key={r.employee_id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                >
                  <button
                    type="button"
                    onClick={() => onToggle(r.employee_id)}
                    className={`w-full text-left p-3 ${
                      isOpen ? "bg-slate-50 dark:bg-slate-800/40" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4" strokeWidth={2} />
                            ) : (
                              <ChevronRight className="h-4 w-4" strokeWidth={2} />
                            )}
                          </span>
                          <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                            {r.employee_name || "—"}
                          </span>
                        </div>
                        <div className="ml-5 font-mono text-xs text-slate-500">
                          {r.employee_code}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[13px] font-semibold tabular-nums">
                          ₹{inr(shownAmount)}
                        </div>
                        <div className="text-xs text-slate-500">
                          {shownCount} claim{shownCount === 1 ? "" : "s"}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2">
                      <RollupChips r={r} only={statusFilter} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Last claim: {formatDate(r.last_claim_at)}
                    </div>
                  </button>
                  {isOpen && (
                    <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-3">
                      {claims === "loading" ? (
                        <p className="text-xs text-slate-500">Loading claims…</p>
                      ) : !claims || claims.length === 0 ? (
                        <p className="text-xs text-slate-500">No claims to show.</p>
                      ) : (
                        <ExpandedClaimsList
                          claims={claims}
                          busyId={busyId}
                          rejectingId={rejectingId}
                          editingId={editingId}
                          types={types}
                          onApprove={onApprove}
                          onForceApprove={onForceApprove}
                          onPay={onPay}
                          onStartReject={onStartReject}
                          onCancelReject={onCancelReject}
                          onReject={onReject}
                          onStartEdit={onStartEdit}
                          onCancelEdit={onCancelEdit}
                          onSaveEdit={onSaveEdit}
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function RollupChips({ r, only = "all" }: { r: EmployeeRollup; only?: StatusFilter }) {
  let chips: { label: string; count: number; amount: string | number; tone: string }[] = [
    { label: "pending", count: r.pending_count, amount: r.pending_amount, tone: "amber" },
    { label: "approved", count: r.approved_count, amount: r.approved_amount, tone: "emerald" },
    { label: "paid", count: r.paid_count, amount: r.paid_amount, tone: "indigo" },
    { label: "rejected", count: r.rejected_count, amount: r.rejected_amount, tone: "rose" },
  ];
  if (only !== "all") chips = chips.filter((c) => c.label === only);
  const palette: Record<string, string> = {
    amber: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300",
    emerald: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
    indigo: "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300",
    rose: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300",
  };
  return (
    <div className="flex flex-wrap gap-1">
      {chips
        .filter((c) => c.count > 0)
        .map((c) => (
          <span
            key={c.label}
            className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${palette[c.tone]}`}
          >
            {c.count} {c.label} · ₹{inr(c.amount)}
          </span>
        ))}
      {chips.every((c) => c.count === 0) && (
        <span className="text-xs text-slate-400">—</span>
      )}
    </div>
  );
}

function ExpandedClaimsList({
  claims,
  busyId,
  rejectingId,
  editingId,
  types,
  onApprove,
  onForceApprove,
  onPay,
  onStartReject,
  onCancelReject,
  onReject,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
}: {
  claims: Claim[];
  busyId: number | null;
  rejectingId: number | null;
  editingId?: number | null;
  types?: ReimbursementType[];
  onApprove: (id: number) => void;
  onForceApprove: (id: number) => void;
  onPay: (id: number) => void;
  onStartReject: (id: number) => void;
  onCancelReject: () => void;
  onReject: (id: number, reason: string) => void;
  onStartEdit?: (id: number) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (
    id: number,
    patch: {
      reimbursement_type_id: number | string;
      amount: string;
      expense_date: string;
      description: string;
      details: Record<string, unknown>;
    },
  ) => void;
}) {
  return (
    <ul className="space-y-2">
      {claims.map((c) => {
        // Admins can edit a claim until it's paid. The inline editor
        // reuses the employee one (InlineEditClaim) and PATCHes via
        // onSaveEdit; the backend still guards paid claims, but we hide
        // the affordance for them so the path is obvious.
        const isEditing = editingId === c.id;
        const canEdit =
          c.status !== "paid" && c.status !== "rejected" && !!onStartEdit;

        if (isEditing && types && onSaveEdit && onCancelEdit) {
          return (
            <li
              key={c.id}
              className="rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 p-3"
            >
              <InlineEditClaim
                claim={c}
                types={types}
                busy={busyId === c.id}
                onCancel={onCancelEdit}
                onSubmit={(patch) => onSaveEdit(c.id, patch)}
              />
            </li>
          );
        }

        return (
          <li
            key={c.id}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {c.reimbursement_type?.name || c.category || "—"}
                  </span>
                  <StatusPill status={c.status} />
                  <span className="text-xs text-slate-500">
                    {formatDate(c.expense_date || c.inserted_at)}
                  </span>
                </div>
                {c.description && (
                  <div className="mt-1 text-xs text-slate-500">{c.description}</div>
                )}
                {renderDetailsInline(c.details, c.reimbursement_type?.code)}
                {c.status === "rejected" && c.reject_reason && (
                  <div className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                    Rejected: {c.reject_reason}
                  </div>
                )}
                <ForwardedToFinanceStamp claim={c} />
                <div className="mt-2">
                  <AttachmentChips atts={c.attachments} />
                </div>
              </div>
              <div className="text-right">
                <div className="text-[13px] font-semibold tabular-nums">₹{inr(c.amount)}</div>
                <div className="mt-2 whitespace-nowrap">
                  {rejectingId === c.id ? (
                    <InlineReject
                      busy={busyId === c.id}
                      onCancel={onCancelReject}
                      onSubmit={(reason) => onReject(c.id, reason)}
                    />
                  ) : (
                    <ActionButtons
                      claim={c}
                      busy={busyId === c.id}
                      hasBill={(c.attachments?.length ?? 0) > 0}
                      onApprove={() => onApprove(c.id)}
                      onForceApprove={() => onForceApprove(c.id)}
                      onReject={() => onStartReject(c.id)}
                      onPay={() => onPay(c.id)}
                      onEdit={canEdit ? () => onStartEdit?.(c.id) : undefined}
                    />
                  )}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ClaimsTable({
  id,
  items,
  isAdmin,
  view,
  busyId,
  rejectingId,
  editingId,
  types,
  onApprove,
  onPay,
  onStartReject,
  onCancelReject,
  onReject,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
}: {
  id?: string;
  items: Claim[];
  isAdmin: boolean;
  view: View;
  busyId: number | null;
  rejectingId: number | null;
  editingId?: number | null;
  types?: ReimbursementType[];
  onApprove: (id: number) => void;
  onPay: (id: number) => void;
  onStartReject: (id: number) => void;
  onCancelReject: () => void;
  onReject: (id: number, reason: string) => void;
  onStartEdit?: (id: number) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (
    id: number,
    patch: {
      reimbursement_type_id: number | string;
      amount: string;
      expense_date: string;
      description: string;
      details: Record<string, unknown>;
    },
  ) => void;
}) {
  const showAdminCols = isAdmin && view === "all";
  // Only the owner can edit their own pending claims. Admin path stays
  // status-transition-only via approve/reject/pay.
  const canEditOwn = !isAdmin;
  // Date range — defaults to this month. Switches to All so the
  // employee can see their full history when they want. Range
  // matches the rest of the app (attendance, leaves).
  const [range, setRange] = useState<DateRange>(rangeForPreset("month"));

  const dateFiltered = useMemo(() => {
    if (range.preset === "all") return items;
    return items.filter((c) => {
      const d = c.expense_date || c.inserted_at?.slice(0, 10) || "";
      return d >= range.from && d <= range.to;
    });
  }, [items, range]);

  const totalAmount = dateFiltered.reduce(
    (s, c) => s + Number(c.amount || 0),
    0
  );

  return (
    <section id={id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Past requests</h2>
        <span className="text-xs text-slate-500">{items.length} record(s) total</span>
      </div>

      <DateRangeFilter
        range={range}
        onChange={setRange}
        summary={`₹${inr(totalAmount)} · ${dateFiltered.length} record(s)`}
        className="mb-4"
      />

      {dateFiltered.length === 0 ? (
        <p className="text-[13px] text-slate-500">
          {items.length === 0
            ? `No claims ${view === "mine" ? "from you yet" : "submitted yet"}.`
            : 'No claims in this range. Pick a wider range or click "All".'}
        </p>
      ) : (
        <>
          {/* Desktop ≥md: table */}
          <div className="hidden md:block overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Expense date</th>
                  {showAdminCols && <th className="px-3 py-2">Employee</th>}
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2">Receipts</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2">Status</th>
                  {showAdminCols && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {dateFiltered.map((c) => {
                  const isEditing = editingId === c.id;
                  const colSpan = 6 + (showAdminCols ? 2 : 0);

                  if (isEditing && types && onSaveEdit && onCancelEdit) {
                    return (
                      <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60">
                        <td colSpan={colSpan} className="px-3 py-3">
                          <InlineEditClaim
                            claim={c}
                            types={types}
                            busy={busyId === c.id}
                            onCancel={onCancelEdit}
                            onSubmit={(patch) => onSaveEdit(c.id, patch)}
                          />
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60 align-top hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{formatDate(c.expense_date || c.inserted_at)}</td>
                      {showAdminCols && (
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{c.employee?.name || "—"}</div>
                          <div className="font-mono text-xs text-slate-500">{c.employee?.employee_code}</div>
                        </td>
                      )}
                      <td className="px-3 py-2 text-slate-700 dark:text-slate-200">{c.reimbursement_type?.name || c.category || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {c.description || (c.details && Object.keys(c.details).length > 0 ? "" : "—")}
                        {renderDetailsInline(c.details, c.reimbursement_type?.code)}
                        {c.status === "rejected" && c.reject_reason && (
                          <div className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                            Rejected: {c.reject_reason}
                          </div>
                        )}
                        <ForwardedToFinanceStamp claim={c} />
                      </td>
                      <td className="px-3 py-2"><AttachmentChips atts={c.attachments} /></td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">₹{inr(c.amount)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col items-start gap-1">
                          <StatusPill status={c.status} />
                          {canEditOwn && c.status === "pending" && onStartEdit && (
                            <button
                              type="button"
                              onClick={() => onStartEdit(c.id)}
                              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                              title="Edit this claim — only allowed while pending"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </td>
                      {showAdminCols && (
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {rejectingId === c.id ? (
                            <InlineReject
                              busy={busyId === c.id}
                              onCancel={onCancelReject}
                              onSubmit={(reason) => onReject(c.id, reason)}
                            />
                          ) : (
                            <ActionButtons
                              claim={c}
                              busy={busyId === c.id}
                              onApprove={() => onApprove(c.id)}
                              onReject={() => onStartReject(c.id)}
                              onPay={() => onPay(c.id)}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile <md: card list */}
          <ul className="md:hidden space-y-2">
            {dateFiltered.map((c) => {
              const isEditing = editingId === c.id;
              if (isEditing && types && onSaveEdit && onCancelEdit) {
                return (
                  <li
                    key={c.id}
                    className="rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 p-3"
                  >
                    <InlineEditClaim
                      claim={c}
                      types={types}
                      busy={busyId === c.id}
                      onCancel={onCancelEdit}
                      onSubmit={(patch) => onSaveEdit(c.id, patch)}
                    />
                  </li>
                );
              }
              return (
                <li
                  key={c.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {c.reimbursement_type?.name || c.category || "—"}
                        </span>
                        <StatusPill status={c.status} />
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {formatDate(c.expense_date || c.inserted_at)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[13px] font-semibold tabular-nums">₹{inr(c.amount)}</div>
                    </div>
                  </div>

                  {showAdminCols && c.employee && (
                    <div className="mt-2 text-xs text-slate-500">
                      {c.employee.name}{" "}
                      <span className="font-mono">· {c.employee.employee_code}</span>
                    </div>
                  )}

                  {c.description && (
                    <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">{c.description}</div>
                  )}
                  {renderDetailsInline(c.details, c.reimbursement_type?.code)}

                  {c.status === "rejected" && c.reject_reason && (
                    <div className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                      Rejected: {c.reject_reason}
                    </div>
                  )}

                  <ForwardedToFinanceStamp claim={c} />

                  {c.attachments && c.attachments.length > 0 && (
                    <div className="mt-2">
                      <AttachmentChips atts={c.attachments} />
                    </div>
                  )}

                  {canEditOwn && c.status === "pending" && onStartEdit && (
                    <div className="mt-3 border-t border-slate-100 dark:border-slate-800/60 pt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onStartEdit(c.id)}
                        className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Edit claim
                      </button>
                    </div>
                  )}

                  {showAdminCols && (
                    <div className="mt-3 border-t border-slate-100 dark:border-slate-800/60 pt-2">
                      {rejectingId === c.id ? (
                        <InlineReject
                          busy={busyId === c.id}
                          onCancel={onCancelReject}
                          onSubmit={(reason) => onReject(c.id, reason)}
                        />
                      ) : (
                        <div className="flex justify-end">
                          <ActionButtons
                            claim={c}
                            busy={busyId === c.id}
                            onApprove={() => onApprove(c.id)}
                            onReject={() => onStartReject(c.id)}
                            onPay={() => onPay(c.id)}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function ActionButtons({
  claim,
  busy,
  hasBill = true,
  onApprove,
  onForceApprove,
  onReject,
  onPay,
  onEdit,
}: {
  claim: Claim;
  busy: boolean;
  // Whether the claim has at least one receipt. When false on a pending
  // claim, the admin gets the quiet "Approve anyway (no bill)" override.
  // Defaults true so the employee-side caller (no override) is unaffected.
  hasBill?: boolean;
  onApprove: () => void;
  // Admin-only override paths. Optional so the employee ClaimsTable can
  // keep passing just approve/reject/pay.
  onForceApprove?: () => void;
  onReject: () => void;
  onPay: () => void;
  onEdit?: () => void;
}) {
  if (claim.status === "pending") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
        <button
          disabled={busy}
          onClick={onApprove}
          className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 disabled:opacity-50"
        >
          Approve
        </button>
        <button
          disabled={busy}
          onClick={onReject}
          className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-500 disabled:opacity-50"
        >
          Reject
        </button>
        {onEdit && (
          <button
            disabled={busy}
            onClick={onEdit}
            className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 disabled:opacity-50"
            title="Edit this claim"
          >
            Edit
          </button>
        )}
        {/* Secondary override — only when there's no receipt to approve
            against. Deliberately quiet so it never competes with the
            primary Approve; confirms before firing. */}
        {onForceApprove && !hasBill && (
          <button
            disabled={busy}
            onClick={onForceApprove}
            className="text-xs font-medium text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 underline decoration-dotted underline-offset-2 disabled:opacity-50"
            title="Approve without a bill — admin override"
          >
            Approve anyway (no bill)
          </button>
        )}
      </div>
    );
  }
  if (claim.status === "approved") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
        <button
          disabled={busy}
          onClick={onPay}
          className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
        >
          Mark paid
        </button>
        {onEdit && (
          <button
            disabled={busy}
            onClick={onEdit}
            className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 disabled:opacity-50"
            title="Edit this approved claim"
          >
            Edit
          </button>
        )}
      </div>
    );
  }
  return <span className="text-xs text-slate-400">—</span>;
}

function InlineReject({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="flex items-center justify-end gap-1.5">
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason"
        className="w-40 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs focus:border-rose-500 focus:outline-none"
        autoFocus
      />
      <button
        disabled={busy || !reason.trim()}
        onClick={() => onSubmit(reason.trim())}
        className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
      >
        Confirm
      </button>
      <button
        disabled={busy}
        onClick={onCancel}
        className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  );
}

function SubFieldsSection({
  fields,
  values,
  onChange,
}: {
  fields: SubField[];
  values: Record<string, unknown>;
  onChange: (key: string, val: unknown) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40 p-4">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
        Tell us more about this expense
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {fields.map((f) => {
          const required = "required" in f && f.required;
          const labelEl = (
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {f.label}
              {required && <span className="text-rose-600 dark:text-rose-400"> *</span>}
            </span>
          );

          if (f.kind === "select") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <select
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  className={inputCls + " mt-1"}
                >
                  <option value="">Select…</option>
                  {f.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          if (f.kind === "text") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <input
                  type="text"
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  placeholder={f.placeholder}
                  className={inputCls + " mt-1"}
                />
              </label>
            );
          }
          if (f.kind === "number") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <input
                  type="number"
                  inputMode="decimal"
                  min={f.min}
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  className={inputCls + " mt-1"}
                />
              </label>
            );
          }
          if (f.kind === "date") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <input
                  type="date"
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  className={inputCls + " mt-1"}
                />
              </label>
            );
          }
          if (f.kind === "month") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <input
                  type="month"
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  className={inputCls + " mt-1"}
                />
              </label>
            );
          }
          if (f.kind === "checkbox") {
            return (
              <label key={f.key} className="flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={Boolean(values[f.key])}
                  onChange={(e) => onChange(f.key, e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-[13px] text-slate-700 dark:text-slate-300">{f.label}</span>
              </label>
            );
          }
          if (f.kind === "textarea") {
            return (
              <label key={f.key} className="block md:col-span-2">
                {labelEl}
                <textarea
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  rows={3}
                  placeholder={f.placeholder}
                  className={inputCls + " mt-1"}
                />
              </label>
            );
          }
          return null;
        })}
      </div>
    </div>
  );
}

// Inline edit for a pending claim — same shape as NewClaimForm but
// prefilled, no file-upload UI (existing receipts are preserved), PATCH
// instead of POST. Disabled the moment status leaves "pending".
function InlineEditClaim({
  claim,
  types,
  busy,
  onCancel,
  onSubmit,
}: {
  claim: Claim;
  types: ReimbursementType[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (patch: {
    reimbursement_type_id: number | string;
    amount: string;
    expense_date: string;
    description: string;
    details: Record<string, unknown>;
  }) => void;
}) {
  const initialTypeId = String(claim.reimbursement_type_id ?? "");
  const [typeId, setTypeId] = useState(initialTypeId);
  const [expenseDate, setExpenseDate] = useState(claim.expense_date || todayIso());
  const [amount, setAmount] = useState(String(claim.amount ?? ""));
  const [description, setDescription] = useState(claim.description || "");
  const [details, setDetails] = useState<Record<string, unknown>>({ ...(claim.details || {}) });
  const [err, setErr] = useState<string | null>(null);

  const selectedType = useMemo(
    () => types.find((t) => String(t.id) === typeId) || null,
    [types, typeId],
  );
  const subFields: SubField[] = useMemo(
    () => (selectedType ? SUB_FIELDS[selectedType.code] || [] : []),
    [selectedType],
  );

  // Only reset details when picking a type DIFFERENT from the original —
  // editing the same type should preserve the existing detail values.
  function changeType(newId: string) {
    if (newId !== typeId && newId !== initialTypeId) {
      setDetails({});
    }
    setTypeId(newId);
  }

  function setDetail(key: string, val: unknown) {
    setDetails((d) => ({ ...d, [key]: val }));
  }

  function save(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!typeId) {
      setErr("Please pick a type.");
      return;
    }
    if (!amount || Number(amount) <= 0) {
      setErr("Enter a valid amount.");
      return;
    }
    for (const f of subFields) {
      const required = "required" in f && f.required;
      if (!required) continue;
      const v = details[f.key];
      if (v === undefined || v === null || v === "") {
        setErr(`${f.label} is required.`);
        return;
      }
    }
    onSubmit({
      reimbursement_type_id: Number(typeId),
      amount,
      expense_date: expenseDate,
      description,
      details,
    });
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
          Editing claim #{claim.id}
        </div>
        <div className="text-xs text-slate-500">
          {claim.status === "approved"
            ? "Approved claim — edits allowed until it's paid."
            : "Locked once it's paid."}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Type <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <select
            value={typeId}
            onChange={(e) => changeType(e.target.value)}
            className={inputCls + " mt-1"}
          >
            <option value="">Please pick a type</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Expense date <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            max={todayIso()}
            className={inputCls + " mt-1"}
          />
        </label>

        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Amount (₹) <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className={inputCls + " mt-1"}
          />
        </label>

        {selectedType?.code !== "other" && (
          <label className="block md:col-span-2">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Description</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className={inputCls + " mt-1"}
            />
          </label>
        )}
      </div>

      {subFields.length > 0 && (
        <SubFieldsSection fields={subFields} values={details} onChange={setDetail} />
      )}

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

function NewClaimForm({
  types,
  onCreated,
}: {
  types: ReimbursementType[];
  onCreated: () => void;
}) {
  const [typeId, setTypeId] = useState<string>("");
  const [expenseDate, setExpenseDate] = useState(todayIso());
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [details, setDetails] = useState<Record<string, unknown>>({});
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const selectedType = useMemo(
    () => types.find((t) => String(t.id) === typeId) || null,
    [types, typeId]
  );
  const subFields: SubField[] = useMemo(
    () => (selectedType ? SUB_FIELDS[selectedType.code] || [] : []),
    [selectedType]
  );

  // Reset details every time the type changes so we don't carry over
  // stale fields from a previously selected category.
  useEffect(() => {
    setDetails({});
  }, [typeId]);

  const total = useMemo(() => {
    return files.reduce((s, f) => s + f.size, 0);
  }, [files]);
  const oversize = files.some((f) => f.size > 5 * 1024 * 1024);

  function setDetail(key: string, val: unknown) {
    setDetails((d) => ({ ...d, [key]: val }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);

    if (!typeId) {
      setErr("Please pick a type of reimbursement.");
      return;
    }
    if (!amount || Number(amount) <= 0) {
      setErr("Enter a valid amount.");
      return;
    }

    // Validate required sub-fields for the selected type.
    for (const f of subFields) {
      const isRequired = "required" in f && f.required;
      if (!isRequired) continue;
      const v = details[f.key];
      if (v === undefined || v === null || v === "") {
        setErr(`${f.label} is required.`);
        return;
      }
    }

    if (!files.length) {
      setErr("Attach at least one supporting receipt.");
      return;
    }
    if (oversize) {
      setErr("Each file must be 5 MB or smaller.");
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("reimbursement_type_id", typeId);
      fd.append("expense_date", expenseDate);
      fd.append("amount", amount);
      if (description) fd.append("description", description);
      fd.append("details", JSON.stringify(details));
      files.forEach((f) => fd.append("attachments[]", f));
      await api("/reimbursements", { method: "POST", body: fd });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not submit");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
    >
      <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">Claim a reimbursement</h2>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Type of reimbursement <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <select
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            className={inputCls + " mt-1"}
          >
            <option value="">Please pick a type</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Expense date <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            max={todayIso()}
            required
            className={inputCls + " mt-1"}
          />
        </label>
      </div>

      {subFields.length > 0 && (
        <SubFieldsSection
          fields={subFields}
          values={details}
          onChange={setDetail}
        />
      )}

      {/* Description is hidden for "Other" because its sub-field is a
          required purpose textarea — having a second textarea right next
          to it would be redundant. */}
      {selectedType?.code !== "other" && (
        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Description (optional)</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className={inputCls + " mt-1"}
          />
        </label>
      )}

      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Amount (₹) <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          className={inputCls + " mt-1"}
        />
      </label>

      <div>
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Upload bill / receipt (maximum 5 MB each){" "}
          <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <label
          className={`mt-1 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-3 text-[13px] transition ${
            files.length === 0
              ? "border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300"
              : "border-emerald-300 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
          }`}
        >
          {files.length === 0 ? (
            <Upload className="h-4 w-4 text-slate-400" strokeWidth={2} />
          ) : (
            <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
          )}
          <span>
            {files.length === 0
              ? "Choose bill / receipt (required)"
              : files.length === 1
                ? "1 bill attached — change?"
                : `${files.length} bills attached — change?`}
          </span>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => setFiles(Array.from(e.target.files || []))}
            className="hidden"
          />
        </label>
        {files.length === 0 && (
          <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
            A bill or receipt is required — the claim can&apos;t be settled without it.
          </p>
        )}
        {files.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            {files.map((f, i) => (
              <li key={i} className="flex items-center justify-between rounded-md bg-slate-50 dark:bg-slate-800 px-2 py-1">
                <span className="truncate">{f.name}</span>
                <span
                  className={`ml-2 shrink-0 tabular-nums ${
                    f.size > 5 * 1024 * 1024 ? "text-rose-600 dark:text-rose-400" : "text-slate-500"
                  }`}
                >
                  {(f.size / 1024).toFixed(0)} KB
                </span>
              </li>
            ))}
            <li className="text-xs tabular-nums text-slate-500">
              Total: {(total / 1024).toFixed(0)} KB
            </li>
          </ul>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <div className="text-xs text-slate-500">* Indicates required fields</div>

      <div>
        <button
          disabled={busy || files.length === 0}
          title={
            files.length === 0
              ? "Attach a bill / receipt first"
              : busy
                ? "Submitting…"
                : "Submit claim"
          }
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Submitting…" : "Request Reimbursement"}
        </button>
      </div>
    </form>
  );
}
