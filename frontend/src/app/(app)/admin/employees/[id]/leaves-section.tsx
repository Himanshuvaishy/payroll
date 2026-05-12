"use client";

import { useState } from "react";
import { api, type LeaveRequest, type LeaveUsage } from "@/lib/api";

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

  // Totals
  const totalDays = leaves
    .filter((r) => r.status === "approved")
    .reduce((s, r) => s + Number(r.days || 0), 0);

  const lopDays = leaves
    .filter((r) => r.status === "approved")
    .reduce((s, r) => s + Number(r.lop_days || 0), 0);

  const pending = leaves.filter((r) => r.status === "pending").length;
  const rejected = leaves.filter((r) => r.status === "rejected").length;

  // Group by financial year (Apr → Mar)
  const byFy: Record<string, LeaveRequest[]> = {};
  for (const r of leaves) {
    if (!r.start_date) continue;
    const d = new Date(r.start_date);
    const fyStart = d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
    const fy = `${fyStart}-${String(fyStart + 1).slice(2)}`;
    (byFy[fy] = byFy[fy] || []).push(r);
  }
  const fyKeys = Object.keys(byFy).sort().reverse();

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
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
        <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50/40 p-3">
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
                <div key={u.id} className="rounded-lg border border-slate-200 bg-white p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-slate-900">{u.name}</span>
                    <span className="text-[11px] text-slate-600">
                      Mo {m}/{mq ?? "∞"} · Yr {y}/{yq ?? "∞"}
                    </span>
                  </div>
                  {yq !== null && (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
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

      {leaves.length === 0 ? (
        <p className="text-sm text-slate-600">No leaves on record.</p>
      ) : (
        <div className="space-y-5">
          {fyKeys.map((fy) => {
            const rows = byFy[fy];
            const fyTotal = rows
              .filter((r) => r.status === "approved")
              .reduce((s, r) => s + Number(r.days || 0), 0);
            return (
              <div key={fy}>
                <div className="mb-2 flex items-baseline justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    FY {fy}
                  </h3>
                  <span className="text-[11px] text-slate-600">
                    {fyTotal} approved day(s) · {rows.length} record(s)
                  </span>
                </div>
                <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
                  <table className="w-full text-sm min-w-[540px]">
                    <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="pb-2">Date</th>
                        <th className="pb-2">Type</th>
                        <th className="pb-2 text-right">Days</th>
                        <th className="pb-2">Reason</th>
                        <th className="pb-2">Status</th>
                        <th className="pb-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows
                        .slice()
                        .sort((a, b) =>
                          (b.start_date || "").localeCompare(a.start_date || "")
                        )
                        .map((r) => (
                          <tr key={r.id} className="border-b border-slate-200/50">
                            <td className="py-2 whitespace-nowrap">
                              {r.start_date}
                              {r.end_date && r.end_date !== r.start_date && (
                                <span className="text-slate-500"> → {r.end_date}</span>
                              )}
                            </td>
                            <td className="py-2 text-slate-400">
                              {r.leave_type?.name ?? "—"}
                            </td>
                            <td className="py-2 text-right">
                              {r.days}
                              {r.lop_days && Number(r.lop_days) > 0 && (
                                <span className="ml-1 rounded-md bg-amber-100 px-1 py-0.5 text-[9px] uppercase tracking-wider text-amber-700">
                                  {r.lop_days} LOP
                                </span>
                              )}
                            </td>
                            <td className="py-2 text-slate-600 max-w-[220px] truncate">
                              {r.reason || "—"}
                            </td>
                            <td className="py-2">
                              <StatusPill status={r.status} />
                            </td>
                            <td className="py-2 text-right">
                              {r.status === "pending" ? (
                                <div className="inline-flex gap-1">
                                  <button
                                    onClick={() => setDecision({ request: r, category: "auto" })}
                                    disabled={busy}
                                    className="rounded-md bg-emerald-100 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    onClick={() => reject(r)}
                                    disabled={busy}
                                    className="rounded-md bg-rose-100 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-slate-600">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {decision && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-semibold">Approve leave</h3>
              <button
                onClick={() => setDecision(null)}
                className="text-sm text-slate-600 hover:text-slate-800"
              >
                ✕
              </button>
            </div>

            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/40 p-3 text-xs text-slate-400">
              <div>
                <span className="text-slate-500">Date: </span>
                {decision.request.start_date}
                {decision.request.end_date && decision.request.end_date !== decision.request.start_date && (
                  <> → {decision.request.end_date}</>
                )}
              </div>
              <div>
                <span className="text-slate-500">Days: </span>
                <b>{decision.request.days}</b>
              </div>
              <div>
                <span className="text-slate-500">Reason: </span>
                {decision.request.reason || "—"}
              </div>
            </div>

            <div className="mt-4">
              <div className="text-xs font-medium text-slate-400 mb-2">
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
                  desc={`All ${decision.request.days} day(s) deducted from salary`}
                  onClick={() => setDecision({ ...decision, category: "lop" })}
                />
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setDecision(null)}
                className="flex-1 rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-100"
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
          ? "border-indigo-500 bg-indigo-50"
          : "border-slate-200 hover:bg-slate-50"
      }`}
    >
      <div className="text-sm font-medium text-slate-900">{title}</div>
      <div className="text-[11px] text-slate-600 mt-0.5">{desc}</div>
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
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-slate-200 bg-slate-50/40 text-slate-800";
  return (
    <div className={`rounded-lg border p-3 ${palette}`}>
      <div className="text-[10px] uppercase tracking-wider opacity-80">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-100 text-emerald-700"
      : status === "rejected"
        ? "bg-rose-100 text-rose-700"
        : "bg-amber-100 text-amber-600";
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}
    >
      {status}
    </span>
  );
}
