"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  api,
  type Claim,
  type ClaimSummary,
  type ReimbursementType,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";

type View = "all" | "mine";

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

function renderDetailsInline(details: Record<string, unknown> | null | undefined) {
  if (!details) return null;
  const entries = Object.entries(details).filter(
    ([, v]) => v !== null && v !== undefined && v !== ""
  );
  if (entries.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
      {entries.map(([k, v]) => (
        <span key={k}>
          <span className="font-medium text-slate-600">{SUB_FIELD_LABEL[k] || k}:</span>{" "}
          {formatDetailValue(k, v)}
        </span>
      ))}
    </div>
  );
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

function formatDate(d?: string | null) {
  if (!d) return "—";
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function ReimbursementsPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [items, setItems] = useState<Claim[]>([]);
  const [summary, setSummary] = useState<ClaimSummary | null>(null);
  const [types, setTypes] = useState<ReimbursementType[]>([]);
  const [view, setView] = useState<View>(isAdmin ? "all" : "mine");
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);

  async function loadClaims() {
    const qs = view === "mine" ? "?mine=true" : "";
    const r = await api<{ data: Claim[] }>(`/reimbursements${qs}`);
    setItems(r.data);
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
    await Promise.all([loadClaims(), loadSummary()]);
  }

  useEffect(() => {
    if (!me) return;
    void loadTypes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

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
      alert(e instanceof Error ? e.message : "Action failed");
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
      alert(e instanceof Error ? e.message : "Reject failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Reimbursements
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Submit organisational expenses you paid out of pocket. Attach receipts and we&apos;ll route them for approval.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <Link
              href="/admin/reimbursement-types"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Manage types
            </Link>
          )}
          {isAdmin && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              <ViewTab active={view === "all"} onClick={() => setView("all")}>
                All claims
              </ViewTab>
              <ViewTab active={view === "mine"} onClick={() => setView("mine")}>
                My claims
              </ViewTab>
            </div>
          )}
          <button
            onClick={() => setShowForm((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showForm ? "Cancel" : "New claim"}
          </button>
        </div>
      </div>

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
            className="text-indigo-600 hover:text-indigo-700 underline"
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

      <ClaimsTable
        id="past-requests"
        items={items}
        isAdmin={isAdmin}
        view={view}
        busyId={busyId}
        rejectingId={rejectingId}
        onApprove={(id) => doAction(id, "approve")}
        onPay={(id) => doAction(id, "pay")}
        onStartReject={(id) => setRejectingId(id)}
        onCancelReject={() => setRejectingId(null)}
        onReject={doReject}
      />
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
  const palette = {
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
    indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
    rose: "border-rose-200 bg-rose-50 text-rose-700",
  }[tone];
  return (
    <div className={`rounded-xl border ${palette} p-4`}>
      <div className="text-[11px] uppercase tracking-wider opacity-80">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{count}</div>
      <div className="text-xs opacity-90">₹{inr(amount)}</div>
    </div>
  );
}

function ViewTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 transition ${
        active ? "bg-indigo-100 text-indigo-700" : "text-slate-600 hover:text-slate-800"
      }`}
    >
      {children}
    </button>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-100 text-emerald-700"
      : status === "rejected"
        ? "bg-rose-100 text-rose-700"
        : status === "paid"
          ? "bg-indigo-100 text-indigo-700"
          : "bg-amber-100 text-amber-700";
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}>
      {status}
    </span>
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
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-100"
          title={a.title}
        >
          <span aria-hidden>📎</span>
          <span className="max-w-[140px] truncate">{a.title}</span>
        </a>
      ))}
    </div>
  );
}

function ClaimsTable({
  id,
  items,
  isAdmin,
  view,
  busyId,
  rejectingId,
  onApprove,
  onPay,
  onStartReject,
  onCancelReject,
  onReject,
}: {
  id?: string;
  items: Claim[];
  isAdmin: boolean;
  view: View;
  busyId: number | null;
  rejectingId: number | null;
  onApprove: (id: number) => void;
  onPay: (id: number) => void;
  onStartReject: (id: number) => void;
  onCancelReject: () => void;
  onReject: (id: number, reason: string) => void;
}) {
  const showAdminCols = isAdmin && view === "all";

  return (
    <section id={id} className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-800">Past requests</h2>
        <span className="text-xs text-slate-500">{items.length} record(s)</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">
          No claims {view === "mine" ? "from you yet" : "submitted yet"}.
        </p>
      ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-sm min-w-[860px]">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="pb-2">Expense date</th>
                {showAdminCols && <th className="pb-2">Employee</th>}
                <th className="pb-2">Type</th>
                <th className="pb-2">Description</th>
                <th className="pb-2">Receipts</th>
                <th className="pb-2 text-right">Amount</th>
                <th className="pb-2">Status</th>
                {showAdminCols && <th className="pb-2 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="border-b border-slate-200/50 align-top">
                  <td className="py-2 text-slate-700">{formatDate(c.expense_date || c.inserted_at)}</td>
                  {showAdminCols && (
                    <td className="py-2">
                      <div className="font-medium">{c.employee?.name || "—"}</div>
                      <div className="text-xs text-slate-600 font-mono">{c.employee?.employee_code}</div>
                    </td>
                  )}
                  <td className="py-2">{c.reimbursement_type?.name || c.category || "—"}</td>
                  <td className="py-2 text-slate-600">
                    {c.description || (c.details && Object.keys(c.details).length > 0 ? "" : "—")}
                    {renderDetailsInline(c.details)}
                    {c.status === "rejected" && c.reject_reason && (
                      <div className="mt-1 text-xs text-rose-600">
                        Rejected: {c.reject_reason}
                      </div>
                    )}
                  </td>
                  <td className="py-2"><AttachmentChips atts={c.attachments} /></td>
                  <td className="py-2 text-right font-medium">₹{inr(c.amount)}</td>
                  <td className="py-2"><StatusPill status={c.status} /></td>
                  {showAdminCols && (
                    <td className="py-2 text-right whitespace-nowrap">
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ActionButtons({
  claim,
  busy,
  onApprove,
  onReject,
  onPay,
}: {
  claim: Claim;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onPay: () => void;
}) {
  if (claim.status === "pending") {
    return (
      <>
        <button
          disabled={busy}
          onClick={onApprove}
          className="mr-3 text-xs font-medium text-emerald-700 hover:text-emerald-800 disabled:opacity-50"
        >
          Approve
        </button>
        <button
          disabled={busy}
          onClick={onReject}
          className="text-xs font-medium text-rose-700 hover:text-rose-800 disabled:opacity-50"
        >
          Reject
        </button>
      </>
    );
  }
  if (claim.status === "approved") {
    return (
      <button
        disabled={busy}
        onClick={onPay}
        className="text-xs font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
      >
        Mark paid
      </button>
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
    <div className="flex items-center justify-end gap-1">
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason"
        className="w-40 rounded border border-slate-300 px-2 py-1 text-xs focus:border-rose-500 focus:outline-none"
        autoFocus
      />
      <button
        disabled={busy || !reason.trim()}
        onClick={() => onSubmit(reason.trim())}
        className="rounded bg-rose-600 px-2 py-1 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
      >
        Confirm
      </button>
      <button
        disabled={busy}
        onClick={onCancel}
        className="text-xs text-slate-500 hover:text-slate-700 disabled:opacity-50"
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
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
      <div className="mb-2 text-xs font-medium text-indigo-700">
        Tell us more about this expense
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {fields.map((f) => {
          const required = "required" in f && f.required;
          const labelEl = (
            <span className="text-xs text-slate-600">
              {f.label}
              {required && <span className="text-rose-600"> *</span>}
            </span>
          );

          if (f.kind === "select") {
            return (
              <label key={f.key} className="block">
                {labelEl}
                <select
                  value={String(values[f.key] ?? "")}
                  onChange={(e) => onChange(f.key, e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-700">{f.label}</span>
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
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
      className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5"
    >
      <h2 className="text-base font-semibold text-slate-800">Claim a reimbursement</h2>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-xs text-slate-600">
            Type of reimbursement <span className="text-rose-600">*</span>
          </span>
          <select
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
          <span className="text-xs text-slate-600">
            Expense date <span className="text-rose-600">*</span>
          </span>
          <input
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            max={todayIso()}
            required
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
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
          <span className="text-xs text-slate-600">Description (optional)</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
        </label>
      )}

      <label className="block">
        <span className="text-xs text-slate-600">
          Amount (₹) <span className="text-rose-600">*</span>
        </span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>

      <div>
        <span className="text-xs text-slate-600">
          Supporting images or documents (maximum 5 MB each){" "}
          <span className="text-rose-600">*</span>
        </span>
        <label className="mt-1 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-indigo-300 bg-indigo-50/40 px-4 py-3 text-sm text-indigo-700 hover:bg-indigo-50">
          <span aria-hidden>📤</span>
          <span>Choose file(s)…</span>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => setFiles(Array.from(e.target.files || []))}
            className="hidden"
          />
        </label>
        {files.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-slate-700">
            {files.map((f, i) => (
              <li key={i} className="flex items-center justify-between rounded bg-slate-50 px-2 py-1">
                <span className="truncate">{f.name}</span>
                <span
                  className={`ml-2 shrink-0 ${
                    f.size > 5 * 1024 * 1024 ? "text-rose-600" : "text-slate-500"
                  }`}
                >
                  {(f.size / 1024).toFixed(0)} KB
                </span>
              </li>
            ))}
            <li className="text-[11px] text-slate-500">
              Total: {(total / 1024).toFixed(0)} KB
            </li>
          </ul>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {err}
        </div>
      )}

      <div className="text-[11px] text-slate-500">* Indicates required fields</div>

      <div>
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Submitting…" : "Request Reimbursement"}
        </button>
      </div>
    </form>
  );
}
