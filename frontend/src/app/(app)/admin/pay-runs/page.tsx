"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Ban, X } from "lucide-react";
import { api, ApiError, type PayRun } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { useDialog, useModalA11y } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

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
                </div>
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
              <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{formatIndianDate(r.period_start)} → {formatIndianDate(r.period_end)}</td>
                <td className="px-3 py-2 capitalize text-slate-600 dark:text-slate-300">{r.status}</td>
                <td className="px-3 py-2 text-slate-500">{r.locked_at ? formatIndianDate(r.locked_at) : "—"}</td>
                <td className="px-3 py-2 text-right">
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
                </td>
              </tr>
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
