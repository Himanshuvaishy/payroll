"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, ApiError, type PayRun } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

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
  const [items, setItems] = useState<PayRun[]>([]);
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
    const r = await api<{ data: PayRun[] }>("/pay-runs");
    setItems(r.data);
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
        alert(e instanceof Error ? e.message : "Generation failed");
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
          void (async () => {
            await api(`/pay-runs/${blockedRun.id}/generate`, { method: "POST" });
            setBlockedRun(null);
            await load();
          })();
        }
        return next;
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : "Decision failed");
    } finally {
      setBusyRow(null);
    }
  }

  async function approveAllRemaining() {
    if (
      !confirm(
        `Approve all ${pending.length} pending late check-in(s) as full day? This counts each as a worked day. Use the per-row buttons if you need a mix.`,
      )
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
      alert(e instanceof Error ? e.message : "Bulk approve failed");
    } finally {
      setBusyRow(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay Runs"
        subtitle="Generate monthly payslips for all employees."
        right={
          <button
            onClick={() => setShowForm((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showForm ? "Cancel" : "New pay run"}
          </button>
        }
      />

      {showForm && (
        <NewRun onCreated={() => { setShowForm(false); void load(); }} />
      )}

      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
        {/* MOBILE — card list (sm:hidden). The desktop table forced a
            560 px horizontal scroll on phones. */}
        <ul className="space-y-2 sm:hidden">
          {items.length === 0 ? (
            <li className="rounded-xl border border-dashed border-slate-300 dark:border-slate-600 p-6 text-center text-sm text-slate-500">
              No pay runs yet.
            </li>
          ) : (
            items.map((r) => (
              <li
                key={`m-pr-${r.id}`}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {formatIndianDate(r.period_start)} → {formatIndianDate(r.period_end)}
                    </div>
                    <div className="mt-0.5 text-[11px] uppercase tracking-wider text-slate-500">
                      {r.status}
                      {r.locked_at && (
                        <span className="ml-2 normal-case text-[11px] tracking-normal text-slate-400">
                          · locked {formatIndianDate(r.locked_at)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-700/60 pt-2">
                  <button
                    className="rounded-md bg-indigo-100 dark:bg-indigo-950 px-3 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 disabled:opacity-50"
                    onClick={() => generate(r)}
                    disabled={r.status !== "draft" || generating === r.id}
                  >
                    {generating === r.id ? "Generating…" : "Generate"}
                  </button>
                  <button
                    className="rounded-md bg-amber-100 dark:bg-amber-950 px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 disabled:opacity-50"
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
        <div className="hidden sm:block overflow-x-auto -mx-5 px-5"><table className="w-full text-sm min-w-[560px]">
          <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
            <tr>
              <th className="pb-2">Period</th>
              <th className="pb-2">Status</th>
              <th className="pb-2">Locked</th>
              <th className="pb-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id} className="border-b border-slate-200/50">
                <td className="py-2 font-semibold text-base">{formatIndianDate(r.period_start)} → {formatIndianDate(r.period_end)}</td>
                <td className="py-2 uppercase text-xs tracking-wider">{r.status}</td>
                <td className="py-2 text-sm text-slate-600 dark:text-slate-400">{r.locked_at ? formatIndianDate(r.locked_at) : "—"}</td>
                <td className="py-2 text-right">
                  <button
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 mr-3 disabled:opacity-50"
                    onClick={() => generate(r)}
                    disabled={r.status !== "draft" || generating === r.id}
                  >
                    {generating === r.id ? "Generating…" : "Generate"}
                  </button>
                  <button
                    className="text-xs text-amber-600 hover:text-amber-700 disabled:opacity-50"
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
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-2xl bg-white dark:bg-slate-800 shadow-2xl">
        <div className="border-b border-slate-200 dark:border-slate-700 bg-amber-50 dark:bg-amber-950/40 px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg">⛔</span>
                <h2 className="text-lg font-semibold text-amber-900 dark:text-amber-200">
                  Cannot generate payroll yet
                </h2>
              </div>
              <p className="mt-1 text-xs text-amber-800">
                {pending.length} late check-in{pending.length === 1 ? "" : "s"} from{" "}
                <span className="font-mono">{formatIndianDate(run.period_start)}</span> →{" "}
                <span className="font-mono">{formatIndianDate(run.period_end)}</span> are still pending your review.
                Decide below — payroll will generate automatically once all are cleared.
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-slate-500 hover:bg-amber-100 hover:text-slate-700"
              aria-label="Close"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 py-3">
          {pending.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              All cleared. Retrying payroll generation…
            </p>
          ) : (
            <ul className="space-y-2">
              {pending.map((p) => (
                <li
                  key={p.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {p.employee_name || p.employee_code || `Employee #${p.employee_id}`}
                        {p.employee_code && (
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {p.employee_code}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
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
                          <span className="ml-2 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-300">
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
                        className="rounded-md bg-emerald-100 dark:bg-emerald-950 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 disabled:opacity-40"
                      >
                        Approve
                      </button>
                      <button
                        disabled={busyRow === p.id || busyRow === -1}
                        onClick={() => onDecide(p.id, "half_day")}
                        className="rounded-md bg-amber-100 dark:bg-amber-950 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-200 disabled:opacity-40"
                      >
                        Half-day
                      </button>
                      <button
                        disabled={busyRow === p.id || busyRow === -1}
                        onClick={() => onDecide(p.id, "absent")}
                        className="rounded-md bg-rose-100 dark:bg-rose-950 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-200 disabled:opacity-40"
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
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-5 py-3">
            <button
              onClick={onClose}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Cancel
            </button>
            <button
              disabled={busyRow !== null}
              onClick={onApproveAll}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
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
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 md:grid-cols-3"
    >
      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Period start</span>
        <input
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Period end</span>
        <input
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          required
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="flex items-end">
        <button
          disabled={busy}
          className="w-full rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Create draft"}
        </button>
      </div>
    </form>
  );
}
