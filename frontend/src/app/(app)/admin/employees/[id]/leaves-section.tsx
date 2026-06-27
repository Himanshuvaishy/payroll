"use client";

import { useEffect, useMemo, useState } from "react";
import {
  api,
  type LeaveRequest,
  type LeaveType,
  type LeaveUsage,
} from "@/lib/api";
import { DateRangeFilter } from "@/components/date-range-filter";
import { useDialog } from "@/components/ui/dialog";
import {
  type DateRange,
  formatIndianDate,
  rangeForPreset,
  today,
} from "@/lib/dates";

type DecisionState = {
  request: LeaveRequest;
};

// Shared shape for the Add / Edit leave modals. Dates are the
// YYYY-MM-DD strings <input type="date"> works with and the API
// expects. `approveNow` only matters for the Add flow (admins can
// pre-approve on creation); it's ignored on edit.
type LeaveForm = {
  leave_type_id: string;
  start_date: string;
  end_date: string;
  reason: string;
  approveNow: boolean;
};

function blankForm(): LeaveForm {
  const t = today();
  return {
    leave_type_id: "",
    start_date: t,
    end_date: t,
    reason: "",
    approveNow: false,
  };
}

// Manual balance-correction form. `days` is kept as the raw input string
// so the field can hold an in-progress value (e.g. "-", "1.") and even
// negative numbers (negative = deduct, positive = grant) without React
// fighting the user as they type; it's parsed to a Number on submit.
type BalanceForm = {
  leave_type_id: string;
  days: string;
  reason: string;
};

function blankBalanceForm(): BalanceForm {
  return { leave_type_id: "", days: "", reason: "" };
}

// `adjustment` is the new manual-correction sum on each usage row. The
// shared LeaveUsage type doesn't declare it yet, so read it via a local
// cast rather than editing the shared type file.
function usageAdjustment(u: LeaveUsage): number {
  const n = Number((u as { adjustment?: string | number }).adjustment ?? 0);
  return Number.isFinite(n) ? n : 0;
}

// `start_date` / `end_date` arrive from the API as ISO strings. Slice
// to the date portion so a value with a time component (defensive —
// the list endpoint sends bare dates today) still binds cleanly to a
// <input type="date">.
function toDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

export function LeavesSection({
  leaves,
  usage,
  employeeId,
  onChanged,
}: {
  leaves: LeaveRequest[];
  usage: LeaveUsage[];
  // The employee this section is showing. Optional so the existing
  // parent call site keeps compiling; when absent we fall back to the
  // employee carried on the leave rows themselves (the list endpoint
  // embeds `employee.id`). Needed to POST a leave on their behalf.
  employeeId?: number;
  onChanged?: () => void;
}) {
  const { confirm, alert } = useDialog();
  const [decision, setDecision] = useState<DecisionState | null>(null);
  const [busy, setBusy] = useState(false);
  // Date range filter — default to the current calendar month so the
  // page is short. Admin can switch to last month / this FY / all /
  // pick a custom range via the inputs below. Shared filter component
  // keeps the UX identical across surfaces (claims, attendance, etc.).
  const [range, setRange] = useState<DateRange>(rangeForPreset("month"));

  // Leave types for the Add / Edit dropdown. Fetched lazily the first
  // time a modal opens so we don't pay the request on every profile
  // view. Cached for the lifetime of the component afterwards.
  const [types, setTypes] = useState<LeaveType[] | null>(null);
  const [typesLoading, setTypesLoading] = useState(false);

  // Add-leave modal: null = closed. Edit-leave modal: the request being
  // edited, or null. Both share the LeaveForm shape via `form`.
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<LeaveRequest | null>(null);
  const [form, setForm] = useState<LeaveForm>(blankForm());
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Adjust-balance modal: false = closed. Reuses its own form/error/saving
  // state so it stays independent of the add/edit leave flow above.
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [balForm, setBalForm] = useState<BalanceForm>(blankBalanceForm());
  const [balErr, setBalErr] = useState<string | null>(null);
  const [balSaving, setBalSaving] = useState(false);

  // Resolve the employee id this section manages. Prefer the explicit
  // prop; otherwise read it off any leave row (all rows belong to the
  // same employee on this page). Null only when no prop AND no rows —
  // in which case "Add leave" can't target anyone, so we hide it.
  const resolvedEmployeeId = useMemo<number | null>(() => {
    if (typeof employeeId === "number") return employeeId;
    for (const r of leaves) {
      if (r.employee?.id != null) return r.employee.id;
    }
    return null;
  }, [employeeId, leaves]);

  async function ensureTypes() {
    if (types || typesLoading) return;
    setTypesLoading(true);
    try {
      const r = await api<{ data: LeaveType[] }>("/leave/types");
      setTypes(r.data);
    } catch {
      // Leave the dropdown empty on failure; the modal still warns the
      // admin (no type selected) so they don't submit a broken request.
      setTypes([]);
    } finally {
      setTypesLoading(false);
    }
  }

  function openAdd() {
    setForm(blankForm());
    setFormErr(null);
    setAddOpen(true);
    void ensureTypes();
  }

  function openEdit(req: LeaveRequest) {
    setForm({
      leave_type_id: req.leave_type?.id ? String(req.leave_type.id) : "",
      start_date: toDateInput(req.start_date),
      end_date: toDateInput(req.end_date) || toDateInput(req.start_date),
      reason: req.reason ?? "",
      approveNow: false,
    });
    setFormErr(null);
    setEditing(req);
    void ensureTypes();
  }

  function closeModals() {
    setAddOpen(false);
    setEditing(null);
    setFormErr(null);
  }

  // Basic client-side guard so we don't fire an obviously-bad request.
  function validateForm(): string | null {
    if (!form.leave_type_id) return "Pick a leave type.";
    if (!form.start_date) return "Pick a start date.";
    if (!form.end_date) return "Pick an end date.";
    if (form.end_date < form.start_date)
      return "End date can't be before the start date.";
    return null;
  }

  async function submitAdd() {
    const v = validateForm();
    if (v) {
      setFormErr(v);
      return;
    }
    if (resolvedEmployeeId == null) {
      setFormErr("Couldn't determine which employee to add this leave for.");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      // `days` is computed server-side. `status` is only sent when the
      // admin ticked "Approve immediately"; omitting it defaults the
      // request to pending.
      const body: Record<string, unknown> = {
        employee_id: resolvedEmployeeId,
        leave_type_id: Number(form.leave_type_id),
        start_date: form.start_date,
        end_date: form.end_date,
        reason: form.reason.trim() || null,
      };
      if (form.approveNow) body.status = "approved";

      await api("/leave/requests", { method: "POST", body });
      closeModals();
      onChanged?.();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Failed to add leave");
    } finally {
      setSaving(false);
    }
  }

  async function submitEdit() {
    if (!editing) return;
    const v = validateForm();
    if (v) {
      setFormErr(v);
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      // Send the editable fields; `days` is recomputed server-side from
      // the new range.
      const body = {
        leave_type_id: Number(form.leave_type_id),
        start_date: form.start_date,
        end_date: form.end_date,
        reason: form.reason.trim() || null,
      };
      await api(`/leave/requests/${editing.id}`, { method: "PATCH", body });
      closeModals();
      onChanged?.();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Failed to update leave");
    } finally {
      setSaving(false);
    }
  }

  function openAdjust() {
    // Pre-select the first leave type so a one-type org doesn't force a
    // redundant pick. Multi-type orgs still see "— Select type —" as the
    // value-"" guard kicks in only when nothing's pre-filled.
    setBalForm({
      ...blankBalanceForm(),
      leave_type_id: usage.length === 1 ? String(usage[0].id) : "",
    });
    setBalErr(null);
    setAdjustOpen(true);
  }

  function closeAdjust() {
    setAdjustOpen(false);
    setBalErr(null);
  }

  async function submitAdjust() {
    if (resolvedEmployeeId == null) {
      setBalErr("Couldn't determine which employee to adjust the balance for.");
      return;
    }
    if (!balForm.leave_type_id) {
      setBalErr("Pick a leave type.");
      return;
    }
    const days = Number(balForm.days);
    if (balForm.days.trim() === "" || !Number.isFinite(days)) {
      setBalErr("Enter a number of days (negative to deduct).");
      return;
    }
    if (days === 0) {
      setBalErr("Days can't be zero — enter a positive grant or negative deduction.");
      return;
    }
    setBalSaving(true);
    setBalErr(null);
    try {
      await api("/leave/balance-adjustments", {
        method: "POST",
        body: {
          employee_id: resolvedEmployeeId,
          leave_type_id: Number(balForm.leave_type_id),
          days,
          reason: balForm.reason.trim() || null,
        },
      });
      closeAdjust();
      // Parent refetches usage + leaves so the corrected balance shows.
      onChanged?.();
    } catch (e) {
      setBalErr(e instanceof Error ? e.message : "Failed to adjust balance");
    } finally {
      setBalSaving(false);
    }
  }

  async function remove(req: LeaveRequest) {
    if (
      !(await confirm({
        title: "Delete this leave?",
        body: (
          <>
            {formatIndianDate(req.start_date)}
            {req.end_date && req.end_date !== req.start_date && (
              <> → {formatIndianDate(req.end_date)}</>
            )}{" "}
            · {req.leave_type?.name ?? "leave"}. This permanently removes the
            record.
          </>
        ),
        tone: "danger",
      }))
    )
      return;
    setBusy(true);
    try {
      await api(`/leave/requests/${req.id}`, { method: "DELETE" });
      onChanged?.();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setBusy(false);
    }
  }

  async function approve(req: LeaveRequest) {
    setBusy(true);
    try {
      await api(`/leave/requests/${req.id}/approve`, {
        method: "POST",
        body: { category: "paid" },
      });
      setDecision(null);
      onChanged?.();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Failed to approve");
    } finally {
      setBusy(false);
    }
  }

  async function reject(req: LeaveRequest) {
    if (!(await confirm({ title: "Reject this leave request?", tone: "danger" }))) return;
    setBusy(true);
    try {
      await api(`/leave/requests/${req.id}/reject`, { method: "POST", body: {} });
      onChanged?.();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Failed to reject");
    } finally {
      setBusy(false);
    }
  }

  // Filter the leave list by the chosen date range. A leave row is in
  // range when [start_date, end_date] overlaps [from, to], so multi-day
  // leaves that straddle the boundary still show up.
  const filteredLeaves = useMemo(() => {
    if (range.preset === "all") return leaves;
    return leaves.filter((r) => {
      const s = r.start_date || "";
      const e = r.end_date || s;
      if (!s) return false;
      return e >= range.from && s <= range.to;
    });
  }, [leaves, range]);

  // Totals are computed against the FILTERED set so the metrics reflect
  // what the admin is actually looking at.
  const totalDays = filteredLeaves
    .filter((r) => r.status === "approved")
    .reduce((s, r) => s + Number(r.days || 0), 0);

  const pending = filteredLeaves.filter((r) => r.status === "pending").length;
  const rejected = filteredLeaves.filter((r) => r.status === "rejected").length;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold tracking-tight">Leaves</h2>
          <span className="text-xs text-slate-500">
            {leaves.length} record(s) total
          </span>
        </div>
        {resolvedEmployeeId != null && (
          <button
            type="button"
            onClick={openAdd}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            + Add leave
          </button>
        )}
      </div>

      {/* Top metrics */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat label="Total approved days" value={totalDays} />
        <Stat label="Pending" value={pending} tone={pending > 0 ? "amber" : undefined} />
        <Stat label="Rejected" value={rejected} />
      </div>

      {/* Quota usage by leave type */}
      {usage.length > 0 && (
        <div className="mb-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Usage by leave type
            </h3>
            {resolvedEmployeeId != null && (
              <button
                type="button"
                onClick={openAdjust}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60"
              >
                Adjust balance
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {usage.map((u) => {
              const m = Number(u.used_this_month);
              const y = Number(u.used_this_year ?? 0);
              const mq = u.monthly_quota ? Number(u.monthly_quota) : null;
              const yq = u.annual_quota ? Number(u.annual_quota) : null;
              const adj = usageAdjustment(u);
              // Effective remaining days: annual quota minus what's used
              // this year, plus any manual correction. Only meaningful
              // when an annual quota is set (otherwise "available" is ∞).
              const available = yq !== null ? yq - y + adj : null;
              return (
                <div key={u.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{u.name}</span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      Mo {m}/{mq ?? "∞"} · Yr {y}/{yq ?? "∞"}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      Available {available !== null ? fmtDays(available) : "∞"}
                    </span>
                    {adj !== 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          adj > 0
                            ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
                        }`}
                        title="Manual balance correction"
                      >
                        {adj > 0 ? "+" : "−"}
                        {fmtDays(Math.abs(adj))} adjusted
                      </span>
                    )}
                  </div>
                  {yq !== null && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
                      <div
                        className={`h-full transition-all ${
                          y > yq ? "bg-rose-500" : y / yq > 0.75 ? "bg-amber-400" : "bg-indigo-500"
                        }`}
                        style={{ width: `${Math.min(100, (y / yq) * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <DateRangeFilter
        range={range}
        onChange={setRange}
        summary={`${totalDays} approved day(s) · ${filteredLeaves.length} record(s)`}
        className="mb-4"
      />

      {filteredLeaves.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {leaves.length === 0
            ? "No leaves on record."
            : "No leaves in this range. Pick a wider range above or click 'All'."}
        </p>
      ) : (
        <div>
          <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <table className="w-full text-sm min-w-[620px]">
              <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  {/* pr-3 / pr-4 between columns so headers don't visually
                      merge ("DAYSREASON") and short cell values don't run
                      into the next column ("1Casual leave"). */}
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Type</th>
                  <th className="pb-2 pr-4 text-right">Days</th>
                  <th className="pb-2 pr-4">Reason</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeaves
                  .slice()
                  .sort((a, b) =>
                    (b.start_date || "").localeCompare(a.start_date || "")
                  )
                  .map((r) => (
                    <tr key={r.id} className="border-b border-slate-200/50">
                      <td className="py-2 pr-4 whitespace-nowrap">
                        {formatIndianDate(r.start_date)}
                        {r.end_date && r.end_date !== r.start_date && (
                          <span className="text-slate-500"> → {formatIndianDate(r.end_date)}</span>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-slate-400 dark:text-slate-500">
                        {r.leave_type?.name ?? "—"}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums">
                        {fmtDays(r.days)}
                      </td>
                      <td className="py-2 pr-4 text-slate-600 dark:text-slate-400 max-w-[220px] truncate">
                        {r.reason || "—"}
                      </td>
                      <td className="py-2 pr-4">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="py-2 text-right">
                        {/* Buttons wrap (flex-wrap + justify-end) so the
                            Approve/Reject/Edit/Delete cluster stacks
                            instead of overflowing on a narrow phone. */}
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          {r.status === "pending" && (
                            <>
                              <button
                                onClick={() => setDecision({ request: r })}
                                disabled={busy}
                                className="rounded-md bg-emerald-100 dark:bg-emerald-950 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                onClick={() => reject(r)}
                                disabled={busy}
                                className="rounded-md bg-rose-100 dark:bg-rose-950 px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => openEdit(r)}
                            disabled={busy}
                            className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => remove(r)}
                            disabled={busy}
                            className="rounded-md border border-rose-300 dark:border-rose-800 px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {decision && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-semibold">Approve leave</h3>
              <button
                onClick={() => setDecision(null)}
                className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 p-3 text-xs text-slate-400 dark:text-slate-500">
              <div>
                <span className="text-slate-500">Date: </span>
                {formatIndianDate(decision.request.start_date)}
                {decision.request.end_date && decision.request.end_date !== decision.request.start_date && (
                  <> → {formatIndianDate(decision.request.end_date)}</>
                )}
              </div>
              <div>
                <span className="text-slate-500">Days: </span>
                <b>{fmtDays(decision.request.days)}</b>
              </div>
              <div>
                <span className="text-slate-500">Reason: </span>
                {decision.request.reason || "—"}
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              This leave will be approved as paid — nothing is deducted from salary.
            </div>

            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setDecision(null)}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => approve(decision.request)}
                disabled={busy}
                className="flex-1 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-400 disabled:opacity-60"
              >
                {busy ? "Approving…" : "Approve"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit leave — one modal, two modes. `editing` non-null =
          edit mode, else `addOpen` = add mode. */}
      {(addOpen || editing) && (
        <LeaveFormModal
          mode={editing ? "edit" : "add"}
          form={form}
          setForm={setForm}
          types={types}
          typesLoading={typesLoading}
          error={formErr}
          saving={saving}
          onCancel={closeModals}
          onSubmit={editing ? submitEdit : submitAdd}
        />
      )}

      {/* Adjust-balance — manual grant/deduct correction. Draws its type
          list from `usage` (the balances already shown above) so no extra
          fetch is needed. */}
      {adjustOpen && (
        <BalanceAdjustModal
          form={balForm}
          setForm={setBalForm}
          usage={usage}
          error={balErr}
          saving={balSaving}
          onCancel={closeAdjust}
          onSubmit={submitAdjust}
        />
      )}
    </section>
  );
}

// Add / Edit leave modal. Mirrors the approve-modal shell already used
// above (fixed overlay, max-w-md card) so it matches the section's look
// rather than introducing a new modal style. The card scrolls
// (max-h-[90vh] overflow-y-auto) and the footer buttons share the row
// via flex-1, so it never horizontal-scrolls on a phone.
function LeaveFormModal({
  mode,
  form,
  setForm,
  types,
  typesLoading,
  error,
  saving,
  onCancel,
  onSubmit,
}: {
  mode: "add" | "edit";
  form: LeaveForm;
  setForm: (f: LeaveForm) => void;
  types: LeaveType[] | null;
  typesLoading: boolean;
  error: string | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const isEdit = mode === "edit";
  const inputCls =
    "mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        <div className="flex items-start justify-between">
          <h3 className="text-base font-semibold">
            {isEdit ? "Edit leave" : "Add leave"}
          </h3>
          <button
            onClick={onCancel}
            className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-500">
              Leave type
            </label>
            <select
              value={form.leave_type_id}
              onChange={(e) =>
                setForm({ ...form, leave_type_id: e.target.value })
              }
              disabled={typesLoading}
              className={inputCls}
            >
              <option value="">
                {typesLoading ? "Loading types…" : "— Select type —"}
              </option>
              {(types ?? []).map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {t.name}
                  {t.code ? ` (${t.code})` : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Two-up on >=sm, stacks on phones */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-slate-500">
                Start date
              </label>
              <input
                type="date"
                value={form.start_date}
                onChange={(e) => {
                  const start_date = e.target.value;
                  // Keep end >= start so the range stays valid as the
                  // admin picks the start first.
                  setForm({
                    ...form,
                    start_date,
                    end_date:
                      form.end_date && form.end_date < start_date
                        ? start_date
                        : form.end_date,
                  });
                }}
                className={inputCls}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">
                End date
              </label>
              <input
                type="date"
                value={form.end_date}
                min={form.start_date || undefined}
                onChange={(e) =>
                  setForm({ ...form, end_date: e.target.value })
                }
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-500">Reason</label>
            <textarea
              rows={3}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="Optional — e.g. family function, medical, etc."
              className={`${inputCls} resize-none`}
            />
          </div>

          {/* Approve-immediately is an Add-only affordance. On edit the
              status is left untouched by the PATCH endpoint, so we hide
              the checkbox to avoid implying it does something. */}
          {!isEdit && (
            <label className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <input
                type="checkbox"
                checked={form.approveNow}
                onChange={(e) =>
                  setForm({ ...form, approveNow: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>
                Approve immediately — skips the pending step and books the
                leave as approved (paid).
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="mt-5 flex gap-2">
          <button
            onClick={onCancel}
            disabled={saving}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            onClick={onSubmit}
            disabled={saving}
            className="flex-1 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {saving
              ? isEdit
                ? "Saving…"
                : "Adding…"
              : isEdit
                ? "Save changes"
                : "Add leave"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Adjust-balance modal. Mirrors the LeaveFormModal shell (fixed overlay,
// max-w-md scrolling card, flex-1 footer buttons) so it matches the
// section's look and never horizontal-scrolls on a phone. Lets an owner
// grant (positive) or deduct (negative) leave days with a reason.
function BalanceAdjustModal({
  form,
  setForm,
  usage,
  error,
  saving,
  onCancel,
  onSubmit,
}: {
  form: BalanceForm;
  setForm: (f: BalanceForm) => void;
  usage: LeaveUsage[];
  error: string | null;
  saving: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const inputCls =
    "mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";

  const parsed = Number(form.days);
  const previewValid = form.days.trim() !== "" && Number.isFinite(parsed) && parsed !== 0;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        <div className="flex items-start justify-between">
          <h3 className="text-base font-semibold">Adjust balance</h3>
          <button
            onClick={onCancel}
            className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <p className="mt-2 text-xs text-slate-500">
          Manually correct this employee&apos;s balance — e.g. grant
          anniversary days, or claw back an over-credit. Positive grants
          days, negative deducts them.
        </p>

        <div className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-500">
              Leave type
            </label>
            <select
              value={form.leave_type_id}
              onChange={(e) =>
                setForm({ ...form, leave_type_id: e.target.value })
              }
              className={inputCls}
            >
              <option value="">— Select type —</option>
              {usage.map((u) => (
                <option key={u.id} value={String(u.id)}>
                  {u.name}
                  {u.code ? ` (${u.code})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-500">
              Days (negative to deduct)
            </label>
            <input
              type="number"
              step="0.5"
              inputMode="decimal"
              value={form.days}
              onChange={(e) => setForm({ ...form, days: e.target.value })}
              placeholder="e.g. 5 to grant, -1 to deduct"
              className={inputCls}
            />
            {previewValid && (
              <p
                className={`mt-1 text-[11px] font-medium ${
                  parsed > 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }`}
              >
                {parsed > 0
                  ? `Grants ${fmtDays(parsed)} day(s).`
                  : `Deducts ${fmtDays(Math.abs(parsed))} day(s).`}
              </p>
            )}
          </div>

          <div>
            <label className="text-xs font-medium text-slate-500">Reason</label>
            <textarea
              rows={3}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
              placeholder="Optional — e.g. work anniversary grant, correction, etc."
              className={`${inputCls} resize-none`}
            />
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="mt-5 flex gap-2">
          <button
            onClick={onCancel}
            disabled={saving}
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            onClick={onSubmit}
            disabled={saving}
            className="flex-1 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Apply adjustment"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "amber";
}) {
  const palette =
    tone === "amber"
      ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
      : "border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 text-slate-800 dark:text-slate-200";
  return (
    <div className={`rounded-lg border p-3 ${palette}`}>
      <div className="text-[10px] uppercase tracking-wider opacity-80">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

// Normalises Decimal-string ("1.0", "1.50") and int ("1") to a single
// human form: "1", "1.5", "0.5". See same helper in employee/[id]/page.tsx
// and admin/approvals/page.tsx. Kept local rather than extracted to a
// shared util — three files of two lines each isn't worth the import
// noise (Shashank 2026-05-29 feedback was just "make it consistent").
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(parseFloat(num.toFixed(2)));
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
      : status === "rejected"
        ? "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
        : "bg-amber-100 dark:bg-amber-950 text-amber-600";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}
    >
      {status}
    </span>
  );
}
