"use client";

import { useMemo, useState } from "react";
import { api, type LeaveRequest, type LeaveUsage } from "@/lib/api";
import { DateRangeFilter } from "@/components/date-range-filter";
import { type DateRange, formatIndianDate, rangeForPreset } from "@/lib/dates";

type DecisionState = {
  request: LeaveRequest;
  category: "paid" | "lop" | "auto";
};

export function LeavesSection({
  leaves,
  usage,
  onChanged,
}: {
  leaves: LeaveRequest[];
  usage: LeaveUsage[];
  onChanged?: () => void;
}) {
  const [decision, setDecision] = useState<DecisionState | null>(null);
  const [busy, setBusy] = useState(false);
  // Date range filter — default to the current calendar month so the
  // page is short. Admin can switch to last month / this FY / all /
  // pick a custom range via the inputs below. Shared filter component
  // keeps the UX identical across surfaces (claims, attendance, etc.).
  const [range, setRange] = useState<DateRange>(rangeForPreset("month"));

  async function approve(req: LeaveRequest, category: "paid" | "lop" | "auto") {
    setBusy(true);
    try {
      await api(`/leave/requests/${req.id}/approve`, {
        method: "POST",
        body: { category },
      });
      setDecision(null);
      onChanged?.();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to approve");
    } finally {
      setBusy(false);
    }
  }

  async function reject(req: LeaveRequest) {
    if (!confirm(`Reject this leave request?`)) return;
    setBusy(true);
    try {
      await api(`/leave/requests/${req.id}/reject`, { method: "POST", body: {} });
      onChanged?.();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to reject");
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

  const lopDays = filteredLeaves
    .filter((r) => r.status === "approved")
    .reduce((s, r) => s + Number(r.lop_days || 0), 0);

  const pending = filteredLeaves.filter((r) => r.status === "pending").length;
  const rejected = filteredLeaves.filter((r) => r.status === "rejected").length;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight">Leaves</h2>
        <span className="text-xs text-slate-500">
          {leaves.length} record(s) total
        </span>
      </div>

      {/* Top metrics */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Total approved days" value={totalDays} />
        <Stat label="Loss-of-Pay days" value={lopDays} tone={lopDays > 0 ? "amber" : undefined} />
        <Stat label="Pending" value={pending} tone={pending > 0 ? "amber" : undefined} />
        <Stat label="Rejected" value={rejected} />
      </div>

      {/* Quota usage by leave type */}
      {usage.length > 0 && (
        <div className="mb-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 p-3">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Usage by leave type
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {usage.map((u) => {
              const m = Number(u.used_this_month);
              const y = Number(u.used_this_year ?? 0);
              const mq = u.monthly_quota ? Number(u.monthly_quota) : null;
              const yq = u.annual_quota ? Number(u.annual_quota) : null;
              return (
                <div key={u.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{u.name}</span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      Mo {m}/{mq ?? "∞"} · Yr {y}/{yq ?? "∞"}
                    </span>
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
            <table className="w-full text-sm min-w-[540px]">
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
                        {r.lop_days && Number(r.lop_days) > 0 && (
                          <span className="ml-1 rounded-md bg-amber-100 dark:bg-amber-950 px-1 py-0.5 text-[9px] uppercase tracking-wider text-amber-700 dark:text-amber-300">
                            {fmtDays(r.lop_days)} LOP
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-4 text-slate-600 dark:text-slate-400 max-w-[220px] truncate">
                        {r.reason || "—"}
                      </td>
                      <td className="py-2 pr-4">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="py-2 text-right">
                        {r.status === "pending" ? (
                          <div className="inline-flex gap-1">
                            <button
                              onClick={() => setDecision({ request: r, category: "auto" })}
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
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-600 dark:text-slate-400">—</span>
                        )}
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

            <div className="mt-4">
              <div className="text-xs font-medium text-slate-400 dark:text-slate-500 mb-2">
                How should this be paid?
              </div>
              <div className="space-y-2">
                <CategoryRow
                  active={decision.category === "auto"}
                  title="Auto (use monthly quota)"
                  desc="Use paid quota first, anything over becomes Loss-of-Pay automatically"
                  onClick={() => setDecision({ ...decision, category: "auto" })}
                />
                <CategoryRow
                  active={decision.category === "paid"}
                  title="✓ Paid (no deduction)"
                  desc="Treat as paid leave — nothing deducted from salary"
                  onClick={() => setDecision({ ...decision, category: "paid" })}
                />
                <CategoryRow
                  active={decision.category === "lop"}
                  title="✗ Loss of Pay (full deduction)"
                  desc={`All ${fmtDays(decision.request.days)} day(s) deducted from salary`}
                  onClick={() => setDecision({ ...decision, category: "lop" })}
                />
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setDecision(null)}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => approve(decision.request, decision.category)}
                disabled={busy}
                className="flex-1 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-400 disabled:opacity-60"
              >
                {busy ? "Approving…" : "Approve"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function CategoryRow({
  active,
  title,
  desc,
  onClick,
}: {
  active: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`block w-full rounded-lg border px-3 py-2 text-left transition ${
        active
          ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40"
          : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700"
      }`}
    >
      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{title}</div>
      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{desc}</div>
    </button>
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
