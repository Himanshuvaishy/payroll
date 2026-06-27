"use client";

import { Fragment, FormEvent, useEffect, useRef, useState, type ReactNode } from "react";
import { Ban, ChevronDown, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { api, ApiError, type PayRun } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { useDialog, useModalA11y } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

// A single line item on a payslip. Mirrors the backend payslip_items
// row. `id` is needed so we can DELETE a manual adjustment, and manual
// adjustments carry code "ADJ" (the only kind the UI lets you remove).
// The shared `Payslip` type in lib/api.ts omits `id` on items, so we
// define the payslip shape locally for this page instead of editing
// the shared type.
type PayslipItem = {
  id: number;
  code: string;
  label: string;
  kind: string; // "earning" | "deduction"
  amount: string | number;
};

// One employee's payslip inside a run. Matches
// GET /payslips?pay_run_id=ID → { data: RunPayslip[] }.
type RunPayslip = {
  id: number;
  employee_id: number;
  gross: string | number;
  deductions: string | number;
  net: string | number;
  employee?: { id?: number; employee_code: string };
  items?: PayslipItem[];
};

// Manual adjustments are tagged with this code on the backend; only
// these get a remove (x) affordance on draft runs.
const ADJ_CODE = "ADJ";

// Compact INR formatter for slip amounts. Backend sends decimals as
// strings; coerce then format with grouping. Falls back to the raw
// value if it isn't numeric.
function inr(v: string | number | null | undefined): string {
  if (v == null) return "—";
  const n = typeof v === "number" ? v : Number(v);
  if (Number.isNaN(n)) return String(v);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(n);
}

// Shape returned by the backend when `generate_payslips` is blocked
// because attendance_logs in the run's period are still pending review.
// See PayrollWeb.PayrollController.generate/2 (kind: "pending_late_reviews").
type PendingReview = {
  id: number;
  employee_id: number;
  employee_code: string | null;
  employee_name: string | null;
  work_date: string;
  check_in_at: string;
  late_reason: string;
  hours_pending: number;
};

export default function PayRunsAdminPage() {
  const { confirm, alert } = useDialog();
  const [items, setItems] = useState<PayRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  // When the backend blocks generation, we open a modal listing every
  // still-pending late check-in for that run's period, with inline
  // Approve / Half-day / Absent buttons. The admin clears them one by
  // one (or all-at-once via the "Approve all remaining" shortcut), and
  // the modal automatically re-triggers generate once the list is
  // empty. See backend `generate_payslips` for the 422 contract.
  const [blockedRun, setBlockedRun] = useState<PayRun | null>(null);
  const [pending, setPending] = useState<PendingReview[]>([]);
  const [busyRow, setBusyRow] = useState<number | null>(null);
  const [generating, setGenerating] = useState<number | null>(null);
  // id of the run whose payslips are expanded inline (null = none).
  const [openRunId, setOpenRunId] = useState<number | null>(null);
  // id of the draft run currently being deleted (disables its button).
  const [deleting, setDeleting] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: PayRun[] }>("/pay-runs");
      setItems(r.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function generate(run: PayRun) {
    setGenerating(run.id);
    try {
      await api(`/pay-runs/${run.id}/generate`, { method: "POST" });
      await load();
    } catch (e) {
      // Backend returns 422 with kind:"pending_late_reviews" when at
      // least one attendance_log in the period is still pending. The
      // raw API helper throws an ApiError exposing the body; we sniff
      // for the discriminator and pop the block modal.
      if (
        e instanceof ApiError &&
        typeof e.body === "object" &&
        e.body.kind === "pending_late_reviews"
      ) {
        setBlockedRun(run);
        setPending((e.body.pending as PendingReview[]) || []);
      } else {
        await alert({
          title: "Generation failed",
          body: e instanceof Error ? e.message : undefined,
          tone: "danger",
        });
      }
    } finally {
      setGenerating(null);
    }
  }

  async function decide(logId: number, decision: "approved" | "half_day" | "absent") {
    setBusyRow(logId);
    try {
      await api(`/admin/attendance/logs/${logId}/review`, {
        method: "POST",
        body: { decision },
      });
      // Drop the row optimistically; if empty, retry generation.
      setPending((rows) => {
        const next = rows.filter((r) => r.id !== logId);
        if (next.length === 0 && blockedRun) {
          // Auto-retry: all rows resolved, fire the generate again.
          // Previously fire-and-forget with no try/catch — a failure
          // here left the admin staring at "Retrying…" forever. Now we
          // surface progress via `generating` and report errors.
          void (async () => {
            setGenerating(blockedRun.id);
            try {
              await api(`/pay-runs/${blockedRun.id}/generate`, { method: "POST" });
              setBlockedRun(null);
              await load();
            } catch (err) {
              await alert({
                title: "Couldn't generate pay run",
                body: err instanceof Error ? err.message : undefined,
                tone: "danger",
              });
            } finally {
              setGenerating(null);
            }
          })();
        }
        return next;
      });
    } catch (e) {
      await alert({
        title: "Decision failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyRow(null);
    }
  }

  async function approveAllRemaining() {
    if (
      !(await confirm({
        title: "Approve all as full day?",
        body: `Approve all ${pending.length} pending late check-in(s) as full day? This counts each as a worked day. Use the per-row buttons if you need a mix.`,
      }))
    )
      return;

    setBusyRow(-1);
    try {
      for (const r of pending) {
        await api(`/admin/attendance/logs/${r.id}/review`, {
          method: "POST",
          body: { decision: "approved" },
        });
      }
      setPending([]);
      if (blockedRun) {
        await api(`/pay-runs/${blockedRun.id}/generate`, { method: "POST" });
        setBlockedRun(null);
        await load();
      }
    } catch (e) {
      await alert({
        title: "Bulk approve failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyRow(null);
    }
  }

  // Delete a *draft* run after confirmation. The backend guards this
  // server-side too: a non-draft run comes back 422 {error:"run_not_draft"}
  // which the api() helper turns into a friendly message we surface.
  async function deleteRun(run: PayRun) {
    if (
      !(await confirm({
        title: "Delete this draft pay run?",
        body: `${formatIndianDate(run.period_start)} → ${formatIndianDate(
          run.period_end
        )} and any generated payslips will be permanently removed. This can't be undone.`,
        tone: "danger",
        confirmLabel: "Delete run",
      }))
    )
      return;

    setDeleting(run.id);
    try {
      await api(`/pay-runs/${run.id}`, { method: "DELETE" });
      if (openRunId === run.id) setOpenRunId(null);
      await load();
    } catch (e) {
      await alert({
        title: "Couldn't delete pay run",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setDeleting(null);
    }
  }

  // Expand/collapse a run's payslips inline.
  function toggleRun(run: PayRun) {
    setOpenRunId((cur) => (cur === run.id ? null : run.id));
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pay Runs"
        subtitle="Generate monthly payslips for all employees."
        right={
          <button
            onClick={() => setShowForm((v) => !v)}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            {showForm ? "Cancel" : "New pay run"}
          </button>
        }
      />

      {showForm && (
        <NewRun onCreated={() => { setShowForm(false); void load(); }} />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : (
        <>
        {/* MOBILE — card list (sm:hidden). The desktop table forced a
            560 px horizontal scroll on phones. */}
        <ul className="space-y-2 sm:hidden">
          {items.length === 0 ? (
            <li className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-[13px] text-slate-500">
              No pay runs yet.
            </li>
          ) : (
            items.map((r) => (
              <li
                key={`m-pr-${r.id}`}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {formatIndianDate(r.period_start)} → {formatIndianDate(r.period_end)}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      <span className="capitalize">{r.status}</span>
                      {r.locked_at && (
                        <span className="ml-2 text-slate-400">
                          · locked {formatIndianDate(r.locked_at)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-800/60 pt-2">
                  <button
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    onClick={() => toggleRun(r)}
                    aria-expanded={openRunId === r.id}
                  >
                    {openRunId === r.id ? (
                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                    Payslips
                  </button>
                  <button
                    className="rounded-md bg-indigo-50 dark:bg-indigo-950/40 px-3 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 disabled:opacity-50"
                    onClick={() => generate(r)}
                    disabled={r.status !== "draft" || generating === r.id}
                  >
                    {generating === r.id ? "Generating…" : "Generate"}
                  </button>
                  <button
                    className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    onClick={async () => {
                      await api(`/pay-runs/${r.id}/lock`, { method: "POST" });
                      await load();
                    }}
                    disabled={r.status !== "draft"}
                  >
                    Lock
                  </button>
                  {r.status === "draft" && (
                    <button
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900/60 px-3 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                      onClick={() => deleteRun(r)}
                      disabled={deleting === r.id}
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                      {deleting === r.id ? "Deleting…" : "Delete run"}
                    </button>
                  )}
                </div>
                {openRunId === r.id && (
                  <div className="mt-2 border-t border-slate-100 dark:border-slate-800/60 pt-2">
                    <PayslipPanel run={r} />
                  </div>
                )}
              </li>
            ))
          )}
        </ul>

        {/* DESKTOP — table once we have horizontal room. */}
        <div className="hidden sm:block overflow-x-auto -mx-4 px-4"><table className="w-full min-w-[560px] text-[13px]">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Period</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Locked</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <FragmentRow key={r.id}>
              <tr className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{formatIndianDate(r.period_start)} → {formatIndianDate(r.period_end)}</td>
                <td className="px-3 py-2 capitalize text-slate-600 dark:text-slate-300">{r.status}</td>
                <td className="px-3 py-2 text-slate-500">{r.locked_at ? formatIndianDate(r.locked_at) : "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  <button
                    className="mr-3 inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                    onClick={() => toggleRun(r)}
                    aria-expanded={openRunId === r.id}
                  >
                    {openRunId === r.id ? (
                      <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                    Payslips
                  </button>
                  <button
                    className="mr-3 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
                    onClick={() => generate(r)}
                    disabled={r.status !== "draft" || generating === r.id}
                  >
                    {generating === r.id ? "Generating…" : "Generate"}
                  </button>
                  <button
                    className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                    onClick={async () => {
                      await api(`/pay-runs/${r.id}/lock`, { method: "POST" });
                      await load();
                    }}
                    disabled={r.status !== "draft"}
                  >
                    Lock
                  </button>
                  {r.status === "draft" && (
                    <button
                      className="ml-3 text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-500 disabled:opacity-50"
                      onClick={() => deleteRun(r)}
                      disabled={deleting === r.id}
                    >
                      {deleting === r.id ? "Deleting…" : "Delete run"}
                    </button>
                  )}
                </td>
              </tr>
              {openRunId === r.id && (
                <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-800/20">
                  <td colSpan={4} className="px-3 py-3">
                    <PayslipPanel run={r} />
                  </td>
                </tr>
              )}
              </FragmentRow>
            ))}
          </tbody>
        </table></div>
        </>
        )}
      </section>

      {blockedRun && (
        <PendingReviewBlocker
          run={blockedRun}
          pending={pending}
          busyRow={busyRow}
          onDecide={decide}
          onApproveAll={approveAllRemaining}
          onClose={() => {
            setBlockedRun(null);
            setPending([]);
          }}
        />
      )}
    </div>
  );
}

function PendingReviewBlocker({
  run,
  pending,
  busyRow,
  onDecide,
  onApproveAll,
  onClose,
}: {
  run: PayRun;
  pending: PendingReview[];
  busyRow: number | null;
  onDecide: (id: number, decision: "approved" | "half_day" | "absent") => void;
  onApproveAll: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, { open: true, onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl"
      >
        <div className="border-b border-slate-200 dark:border-slate-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Ban className="h-4 w-4 text-amber-600 dark:text-amber-400" strokeWidth={2} />
                <h2 className="text-base font-semibold tracking-tight text-amber-900 dark:text-amber-200">
                  Cannot generate payroll yet
                </h2>
              </div>
              <p className="mt-1 text-xs text-amber-800 dark:text-amber-300/90">
                {pending.length} late check-in{pending.length === 1 ? "" : "s"} from{" "}
                <span className="font-mono">{formatIndianDate(run.period_start)}</span> →{" "}
                <span className="font-mono">{formatIndianDate(run.period_end)}</span> are still pending your review.
                Decide below — payroll will generate automatically once all are cleared.
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-md p-1 text-slate-500 hover:bg-amber-100 dark:hover:bg-amber-900/40 hover:text-slate-700"
              aria-label="Close"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-4 py-3">
          {pending.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-slate-500">
              All cleared. Retrying payroll generation…
            </p>
          ) : (
            <ul className="space-y-2">
              {pending.map((p) => (
                <li
                  key={p.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                        {p.employee_name || p.employee_code || `Employee #${p.employee_id}`}
                        {p.employee_code && (
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {p.employee_code}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        <span className="font-mono">{formatIndianDate(p.work_date)}</span>
                        {" · checked in at "}
                        <span className="font-mono">
                          {new Date(p.check_in_at).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: true,
                          })}
                        </span>
                        {p.hours_pending != null && (
                          <span className="ml-2 rounded-md bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                            {Math.round(p.hours_pending)}h pending
                          </span>
                        )}
                      </div>
                      {p.late_reason && (
                        <div className="mt-1 text-xs italic text-slate-500">
                          &ldquo;{p.late_reason}&rdquo;
                        </div>
                      )}
                    </div>
                    <div className="flex flex-shrink-0 gap-1.5">
                      <button
                        disabled={busyRow === p.id || busyRow === -1}
                        onClick={() => onDecide(p.id, "approved")}
                        className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 disabled:opacity-40"
                      >
                        Approve
                      </button>
                      <button
                        disabled={busyRow === p.id || busyRow === -1}
                        onClick={() => onDecide(p.id, "half_day")}
                        className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 disabled:opacity-40"
                      >
                        Half-day
                      </button>
                      <button
                        disabled={busyRow === p.id || busyRow === -1}
                        onClick={() => onDecide(p.id, "absent")}
                        className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-40"
                      >
                        Absent
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {pending.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-3">
            <button
              onClick={onClose}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
            >
              Cancel
            </button>
            <button
              disabled={busyRow !== null}
              onClick={onApproveAll}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {busyRow === -1 ? "Approving all…" : `Approve all ${pending.length} as full day`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NewRun({ onCreated }: { onCreated: () => void }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/pay-runs", {
        method: "POST",
        body: { period_start: start, period_end: end },
      });
      onCreated();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 md:grid-cols-3"
    >
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Period start</span>
        <input
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Period end</span>
        <input
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="flex items-end">
        <button
          disabled={busy}
          className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Create draft"}
        </button>
      </div>
    </form>
  );
}

// Tiny wrapper so each expandable desktop run can render two sibling
// <tr>s (the row + its payslip drawer) under a single React key without
// an illegal wrapper element inside <tbody>.
function FragmentRow({ children }: { children: ReactNode }) {
  return <Fragment>{children}</Fragment>;
}

// Inline payslip drawer for a single run. Loads its payslips on mount
// and whenever asked to reload (after an adjustment add/remove). For
// draft runs each payslip can be tweaked; locked/paid runs are fully
// read-only — no add form, no remove (x).
function PayslipPanel({ run }: { run: PayRun }) {
  const { confirm, alert } = useDialog();
  const editable = run.status === "draft";
  const [slips, setSlips] = useState<RunPayslip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // payslip_item id currently being removed (disables its x).
  const [removing, setRemoving] = useState<number | null>(null);

  async function loadSlips() {
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ data: RunPayslip[] }>(
        `/payslips?pay_run_id=${run.id}`
      );
      setSlips(r.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load payslips.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSlips();
    // Reload when the run identity changes. loadSlips is stable enough
    // for this inline panel; run.id is the meaningful dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id]);

  async function removeItem(item: PayslipItem) {
    if (
      !(await confirm({
        title: "Remove this adjustment?",
        body: `${item.label} (${inr(item.amount)}) will be removed from this payslip.`,
        tone: "danger",
        confirmLabel: "Remove",
      }))
    )
      return;
    setRemoving(item.id);
    try {
      await api(`/payslip-items/${item.id}`, { method: "DELETE" });
      await loadSlips();
    } catch (e) {
      await alert({
        title: "Couldn't remove adjustment",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setRemoving(null);
    }
  }

  if (loading) return <SkeletonRows rows={3} />;

  if (error)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
        <span>{error}</span>
        <button
          onClick={() => void loadSlips()}
          className="font-medium underline underline-offset-2 hover:text-rose-900 dark:hover:text-rose-100"
        >
          Retry
        </button>
      </div>
    );

  if (slips.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-4 text-center text-xs text-slate-500">
        No payslips yet. Generate this run first.
      </p>
    );

  return (
    <ul className="space-y-2">
      {slips.map((s) => (
        <li
          key={s.id}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
              {s.employee?.employee_code || `Employee #${s.employee_id}`}
            </div>
            <div className="text-xs text-slate-500">
              Net{" "}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {inr(s.net)}
              </span>
            </div>
          </div>

          {s.items && s.items.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-slate-100 dark:border-slate-800/60 pt-2">
              {s.items.map((it, idx) => {
                const isDeduction = it.kind === "deduction";
                const isManual = it.code === ADJ_CODE;
                return (
                  <li
                    key={it.id ?? `${s.id}-${it.code}-${idx}`}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="min-w-0 truncate text-slate-600 dark:text-slate-300">
                      {it.label}
                      {isManual && (
                        <span className="ml-1.5 rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                          manual
                        </span>
                      )}
                    </span>
                    <span className="flex flex-shrink-0 items-center gap-2">
                      <span
                        className={
                          isDeduction
                            ? "font-medium text-rose-600 dark:text-rose-400"
                            : "font-medium text-emerald-600 dark:text-emerald-400"
                        }
                      >
                        {isDeduction ? "−" : "+"}
                        {inr(it.amount)}
                      </span>
                      {editable && isManual && (
                        <button
                          onClick={() => removeItem(it)}
                          disabled={removing === it.id}
                          aria-label={`Remove ${it.label}`}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 disabled:opacity-40"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {editable ? (
            <AddAdjustmentForm payslipId={s.id} onAdded={() => void loadSlips()} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// Per-payslip "Add adjustment" control. kind = Bonus (earning) |
// Deduction; a label; a positive amount. POSTs to
// /payslips/:id/adjustments and asks the parent to reload on success.
function AddAdjustmentForm({
  payslipId,
  onAdded,
}: {
  payslipId: number;
  onAdded: () => void;
}) {
  const { alert } = useDialog();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"earning" | "deduction">("earning");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

  function reset() {
    setKind("earning");
    setLabel("");
    setAmount("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = label.trim();
    const amt = Number(amount);
    if (!trimmed) {
      await alert({ title: "Add a label for this adjustment." });
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      await alert({ title: "Enter an amount greater than zero." });
      return;
    }
    setBusy(true);
    try {
      await api(`/payslips/${payslipId}/adjustments`, {
        method: "POST",
        body: { label: trimmed, kind, amount: amt },
      });
      reset();
      setOpen(false);
      onAdded();
    } catch (err) {
      await alert({
        title: "Couldn't add adjustment",
        body: err instanceof Error ? err.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
        Add adjustment
      </button>
    );

  return (
    <form
      onSubmit={submit}
      className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-2 sm:grid-cols-[auto_1fr_auto_auto]"
    >
      <select
        value={kind}
        onChange={(e) => setKind(e.target.value as "earning" | "deduction")}
        className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
      >
        <option value="earning">Bonus</option>
        <option value="deduction">Deduction</option>
      </select>
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Label (e.g. Diwali bonus)"
        className="min-w-0 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
      />
      <input
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        placeholder="Amount"
        className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs focus:border-indigo-500 focus:outline-none sm:w-28"
      />
      <div className="flex items-center gap-1.5">
        <button
          type="submit"
          disabled={busy}
          className="flex-1 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60 sm:flex-none"
        >
          {busy ? "Adding…" : "Add"}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          aria-label="Cancel adjustment"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2} />
        </button>
      </div>
    </form>
  );
}
