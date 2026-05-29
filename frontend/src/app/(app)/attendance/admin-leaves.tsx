"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  api,
  type Employee,
  type LeaveRequest,
  type LeaveType,
} from "@/lib/api";
import { DateRangeFilter } from "@/components/date-range-filter";
import { type DateRange, formatIndianDate, rangeForPreset } from "@/lib/dates";

type View = "all" | "mine";

export function LeaveRequestsTable({
  requests,
  isAdmin,
  onChanged,
  types,
}: {
  requests: LeaveRequest[];
  isAdmin: boolean;
  onChanged: () => void;
  types: LeaveType[];
}) {
  const [view, setView] = useState<View>(isAdmin ? "all" : "mine");
  const [filtered, setFiltered] = useState<LeaveRequest[]>(requests);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [showMarkForm, setShowMarkForm] = useState(false);
  // Date range — defaults to this month so the table is short.
  // Pending requests in any month still show up via the standalone
  // "Pending late check-ins" cards on /admin/attendance; this table
  // is meant for browsing history.
  const [range, setRange] = useState<DateRange>(rangeForPreset("month"));

  // Filter the "fetched" leaves by date range. Multi-day leaves are
  // included if any part of them overlaps the window.
  const dateFiltered = useMemo(() => {
    if (range.preset === "all") return filtered;
    return filtered.filter((r) => {
      const s = r.start_date || "";
      const e = r.end_date || s;
      if (!s) return false;
      return e >= range.from && s <= range.to;
    });
  }, [filtered, range]);

  useEffect(() => {
    if (!isAdmin) {
      setFiltered(requests);
      return;
    }
    let active = true;
    (async () => {
      try {
        const r = await api<{ data: LeaveRequest[] }>(
          view === "mine" ? "/leave/requests?mine=true" : "/leave/requests"
        );
        if (active) setFiltered(r.data);
      } catch {
        if (active) setFiltered([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [view, isAdmin, requests]);

  async function setStatus(req: LeaveRequest, action: "approve" | "reject") {
    if (action === "approve") {
      // Warn admin if part of this request will become Loss of Pay.
      // We can't easily compute it client-side without quota+used data per
      // type, so we just remind them about the auto-LOP rule.
      const days = Number(req.days);
      const ok = confirm(
        `Approve ${days} day(s) for ${req.employee?.name ?? "this employee"}?\n\n` +
          `If this exceeds their monthly quota, the over-quota days will be automatically marked as Loss of Pay (deducted from salary).`
      );
      if (!ok) return;
    }

    setBusyId(req.id);
    try {
      await api(`/leave/requests/${req.id}/${action}`, { method: "POST", body: {} });
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(id: number) {
    if (!confirm("Delete this leave request? This cannot be undone.")) return;
    setBusyId(id);
    try {
      await api(`/leave/requests/${id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  // Employee-side withdrawal — soft-cancels the leave (status flips to
  // "cancelled"). Allowed only on pending or approved-not-yet-started
  // rows. Backend enforces the actual rules; we just present the option.
  async function withdraw(req: LeaveRequest) {
    const days = req.days;
    if (!confirm(`Withdraw this ${days}-day ${req.leave_type?.name || ""} leave request?`)) return;
    setBusyId(req.id);
    try {
      await api(`/leave/requests/${req.id}/cancel`, { method: "POST", body: {} });
      onChanged();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Withdraw failed");
    } finally {
      setBusyId(null);
    }
  }

  const todayIso = (() => {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  })();

  // Backend computes can_withdraw with the full rule:
  //   * status ∈ {pending, approved}
  //   * start_date today or future
  //   * if start_date is TODAY, current IST < shift start time
  // Frontend just renders the flag — keeps web and backend in lock-step.
  function canWithdraw(r: LeaveRequest) {
    return !!r.can_withdraw;
  }

  const counts = {
    pending: dateFiltered.filter((r) => r.status === "pending").length,
    approved: dateFiltered.filter((r) => r.status === "approved").length,
    rejected: dateFiltered.filter((r) => r.status === "rejected").length,
  };

  const totalApprovedDays = dateFiltered
    .filter((r) => r.status === "approved")
    .reduce((s, r) => s + Number(r.days || 0), 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/60 pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Leave requests
          </h2>
          {isAdmin && view === "all" && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              {counts.pending} pending · {counts.approved} approved · {counts.rejected} rejected
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <>
              <button
                onClick={() => setShowMarkForm((v) => !v)}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                {showMarkForm ? "Close" : "Mark leave for employee"}
              </button>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1 text-xs">
                <Tab active={view === "all"} onClick={() => setView("all")}>
                  All
                </Tab>
                <Tab active={view === "mine"} onClick={() => setView("mine")}>
                  Mine
                </Tab>
              </div>
            </>
          )}
        </div>
      </div>

      {isAdmin && showMarkForm && (
        <MarkLeaveForm
          types={types}
          onDone={() => {
            setShowMarkForm(false);
            onChanged();
          }}
        />
      )}

      <DateRangeFilter
        range={range}
        onChange={setRange}
        summary={`${totalApprovedDays} approved day(s) · ${dateFiltered.length} record(s)`}
        className="mb-3"
      />

      {dateFiltered.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-8 text-center">
          <div className="text-3xl" aria-hidden>🌴</div>
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {filtered.length === 0
              ? `No leave requests ${view === "mine" ? "from you" : "in this company"} yet.`
              : "Nothing in this range."}
          </p>
          <p className="text-xs text-slate-500">
            {filtered.length === 0
              ? "When someone files leave, it'll show up here."
              : 'Pick a wider range or click "All".'}
          </p>
        </div>
      ) : (
        <>
        {/* MOBILE — card list. Tables forced a 700px horizontal scroll
            on phones; stacking each leave into its own card keeps
            every field readable at 375px and below. */}
        <ul className="space-y-2 sm:hidden">
          {dateFiltered.map((r) => (
            <li
              key={`m-${r.id}`}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {isAdmin && view === "all" && (
                    <div className="mb-1">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {r.employee?.name || "—"}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {r.employee?.employee_code}
                      </div>
                    </div>
                  )}
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {r.leave_type?.name}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    {formatIndianDate(r.start_date)} → {formatIndianDate(r.end_date)}
                    <span className="ml-2 font-medium text-slate-700 dark:text-slate-300">
                      {fmtDays(r.days)} day{Number(r.days) === 1 ? "" : "s"}
                    </span>
                    {r.lop_days && Number(r.lop_days) > 0 ? (
                      <span className="ml-2 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        {fmtDays(r.lop_days)} LOP
                      </span>
                    ) : null}
                  </div>
                </div>
                <StatusPill status={r.status} />
              </div>
              {r.reason && (
                <div className="mt-2 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                  {r.reason}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-700/60 pt-2">
                {isAdmin ? (
                  <>
                    {r.status === "pending" && (
                      <>
                        <button
                          disabled={busyId === r.id}
                          onClick={() => setStatus(r, "approve")}
                          className="rounded-md bg-emerald-100 dark:bg-emerald-950 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          disabled={busyId === r.id}
                          onClick={() => setStatus(r, "reject")}
                          className="rounded-md bg-rose-100 dark:bg-rose-950 px-3 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    <button
                      disabled={busyId === r.id}
                      onClick={() => remove(r.id)}
                      className="rounded-md bg-slate-100 dark:bg-slate-700 px-3 py-1 text-xs text-slate-600 dark:text-slate-300 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </>
                ) : canWithdraw(r) ? (
                  <button
                    disabled={busyId === r.id}
                    onClick={() => withdraw(r)}
                    className="rounded-md bg-rose-100 dark:bg-rose-950 px-3 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 disabled:opacity-50"
                  >
                    Withdraw
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                )}
              </div>
            </li>
          ))}
        </ul>

        {/* DESKTOP / tablet — the table view (≥640px). Original markup
            preserved; the min-w only kicks in once we're past sm,
            where horizontal real estate exists. */}
        <div className="hidden sm:block overflow-x-auto -mx-5 px-5">
          <table className="w-full text-sm min-w-[700px]">
            <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr>
                {isAdmin && view === "all" && <th className="pb-2">Employee</th>}
                <th className="pb-2">Type</th>
                <th className="pb-2">From</th>
                <th className="pb-2">To</th>
                <th className="pb-2">Days</th>
                <th className="pb-2">Reason</th>
                <th className="pb-2">Status</th>
                <th className="pb-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {dateFiltered.map((r) => (
                <tr key={r.id} className="border-b border-slate-200/50">
                  {isAdmin && view === "all" && (
                    <td className="py-2">
                      <div className="font-medium">{r.employee?.name || "—"}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {r.employee?.employee_code}
                      </div>
                    </td>
                  )}
                  <td className="py-2">{r.leave_type?.name}</td>
                  <td className="py-2">{formatIndianDate(r.start_date)}</td>
                  <td className="py-2">{formatIndianDate(r.end_date)}</td>
                  <td className="py-2 pr-3 tabular-nums">
                    {fmtDays(r.days)}
                    {r.lop_days && Number(r.lop_days) > 0 ? (
                      <span className="ml-2 rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        {fmtDays(r.lop_days)} LOP
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 text-slate-600 dark:text-slate-400 max-w-[180px] truncate">
                    {r.reason || "—"}
                  </td>
                  <td className="py-2">
                    <StatusPill status={r.status} />
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {isAdmin ? (
                      <>
                        {r.status === "pending" && (
                          <>
                            <button
                              disabled={busyId === r.id}
                              onClick={() => setStatus(r, "approve")}
                              className="text-xs text-emerald-700 dark:text-emerald-300 hover:text-emerald-700 mr-3 disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              disabled={busyId === r.id}
                              onClick={() => setStatus(r, "reject")}
                              className="text-xs text-rose-700 dark:text-rose-300 hover:text-rose-700 mr-3 disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        <button
                          disabled={busyId === r.id}
                          onClick={() => remove(r.id)}
                          className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      // Employee side: only show Withdraw on their own
                      // pending/approved-not-yet-started leaves. Rejected
                      // and cancelled rows have no action.
                      canWithdraw(r) ? (
                        <button
                          disabled={busyId === r.id}
                          onClick={() => withdraw(r)}
                          className="text-xs text-rose-700 dark:text-rose-300 hover:text-rose-800 disabled:opacity-50"
                        >
                          Withdraw
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </>
  );
}

function Tab({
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
      className={`rounded-md px-3 py-1 transition ${
        active ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300" : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
      }`}
    >
      {children}
    </button>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
      : status === "rejected"
        ? "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300"
        : "bg-amber-100 dark:bg-amber-950 text-amber-600";
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}>
      {status}
    </span>
  );
}

// Normalises Decimal-string ("1.0", "1.50") and int ("1") to a single
// human form: "1", "1.5", "0.5". Local copy (same helper also lives in
// employees/[id]/page.tsx, employees/[id]/leaves-section.tsx, and
// admin/approvals/page.tsx) — Shashank 2026-05-29 wanted uniform reads
// across every leave-record view.
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(parseFloat(num.toFixed(2)));
}

// ---------------- Admin: mark leave on behalf of an employee ----------------

function MarkLeaveForm({
  types,
  onDone,
}: {
  types: LeaveType[];
  onDone: () => void;
}) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState<number | "">("");
  const [leaveTypeId, setLeaveTypeId] = useState<number | "">(types[0]?.id ?? "");
  const [dates, setDates] = useState<string[]>([""]);
  const [reason, setReason] = useState("");
  const [preApprove, setPreApprove] = useState(true);
  const [markAsLop, setMarkAsLop] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ data: Employee[] }>("/employees").then((r) => setEmployees(r.data));
  }, []);

  function setDate(i: number, value: string) {
    setDates((prev) => prev.map((d, idx) => (idx === i ? value : d)));
  }

  function addDate() {
    setDates((prev) => [...prev, ""]);
  }

  function removeDate(i: number) {
    setDates((prev) => (prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);

    if (!employeeId || !leaveTypeId) {
      setErr("Pick an employee and a leave type.");
      return;
    }
    const valid = dates.filter((d) => d).map((d) => d.trim());
    if (valid.length === 0) {
      setErr("Add at least one date.");
      return;
    }

    setBusy(true);
    let created = 0;
    let firstError: string | null = null;
    try {
      // Each date becomes a one-day leave request. This handles the
      // "mark leave on these specific exam dates" case: 7, 12, 16, 21, 29, 2, 4
      for (const d of valid) {
        try {
          await api("/leave/requests", {
            method: "POST",
            body: {
              employee_id: employeeId,
              leave_type_id: leaveTypeId,
              start_date: d,
              end_date: d,
              reason,
              status: preApprove ? "approved" : "pending",
              mark_as_lop: markAsLop,
            },
          });
          created += 1;
        } catch (e) {
          if (!firstError) firstError = e instanceof Error ? e.message : "failed";
        }
      }

      if (created === 0 && firstError) {
        setErr(firstError);
      } else if (firstError) {
        setErr(`${created} of ${valid.length} created. First error: ${firstError}`);
      } else {
        onDone();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="mb-4 grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 sm:grid-cols-2"
    >
      <div className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-400">
        Mark leave on behalf of an employee. Useful when someone gives you specific
        dates by message — add each date below and submit.
      </div>

      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Employee *</span>
        <select
          value={employeeId}
          onChange={(e) => setEmployeeId(Number(e.target.value) || "")}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          required
        >
          <option value="">Pick employee…</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.user?.name || e.employee_code} ({e.employee_code})
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Leave type *</span>
        <select
          value={leaveTypeId}
          onChange={(e) => setLeaveTypeId(Number(e.target.value) || "")}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          required
        >
          {types.length === 0 && <option value="">Add a type first</option>}
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      <div className="sm:col-span-2">
        <span className="text-xs text-slate-600 dark:text-slate-400">Dates *</span>
        <div className="mt-1 space-y-2">
          {dates.map((d, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="date"
                value={d}
                onChange={(e) => setDate(i, e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => removeDate(i)}
                disabled={dates.length === 1}
                className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-rose-700 disabled:opacity-30"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addDate}
          className="mt-2 rounded-md border border-slate-300 dark:border-slate-600 px-3 py-1 text-xs text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          + Add another date
        </button>
      </div>

      <label className="block sm:col-span-2">
        <span className="text-xs text-slate-600 dark:text-slate-400">Reason</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder='e.g. "Exams"'
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        />
      </label>

      <label className="sm:col-span-2 flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500">
        <input
          type="checkbox"
          checked={preApprove}
          onChange={(e) => setPreApprove(e.target.checked)}
          className="rounded border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-700"
        />
        Pre-approve (skip the pending step — useful when you&apos;re marking leave for someone, not approving their request)
      </label>

      <label className="sm:col-span-2 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
        <input
          type="checkbox"
          checked={markAsLop}
          onChange={(e) => setMarkAsLop(e.target.checked)}
          className="rounded border-amber-700 bg-amber-900/30"
        />
        Mark as Loss of Pay (deduct from salary). Leave unchecked to use monthly quota — over-quota days will become LOP automatically when approved.
      </label>

      {err && (
        <div className="sm:col-span-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <div className="sm:col-span-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Saving…" : `Mark ${dates.filter((d) => d).length || ""} day(s)`}
        </button>
      </div>
    </form>
  );
}
