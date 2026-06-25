"use client";

// In-app (React) attendance preview — replaces the server-HTML iframe so
// owner/admin/HR can review the per-employee summary AND edit the
// underlying day records inline (edit check-in/out time, change
// Present/Half/Absent, clear a wrong record), then Download the PDF.
// Mirrors the Templates live-preview pattern. Per Himanshu 2026-06-25.

import { useCallback, useEffect, useState } from "react";
import {
  X,
  ChevronDown,
  ChevronRight,
  Pencil,
  Download as DownloadIcon,
} from "lucide-react";
import { api } from "@/lib/api";

type SummaryRow = {
  employee_id: number;
  employee_code: string;
  name: string | null;
  shift: string | null;
  date_of_joining: string | null;
  working_duration: string;
  total_leaves: string;
  days_worked: number;
  half_days: number;
  absences: number;
  approved_leaves: string;
  pending_leaves: string;
  late_marks: number;
  total_hours: number;
  avg_check_in_ist: string;
  working_days: number;
  attendance_pct: string;
  net_pct: string;
  leave_plus_absent: string;
  status: string;
  last_worked: string | null;
};

type ReportData = {
  company: string;
  from: string;
  to: string;
  summary: SummaryRow[];
};

type DayLog = {
  id: number;
  work_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  hours: number | null;
  review_status: string | null;
};

const SHIFT_LABELS: Record<string, string> = {
  morning: "Kitchen AM",
  evening: "Kitchen PM",
  tech: "Tech",
  ops: "Ops",
};
const shiftLabel = (s: string | null) => (s ? SHIFT_LABELS[s] || s : "—");

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
  });
}
function fmtHours(h: number | null): string {
  if (h == null) return "—";
  const t = Number(h);
  const hh = Math.floor(t);
  const mm = Math.round((t - hh) * 60);
  return mm ? `${hh}h ${mm}m` : `${hh}h`;
}
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}
function pct(v: string): string {
  return v === "—" || v === "" ? "—" : `${v}%`;
}

// IST helpers (same as the employee-detail edit modal) — show + send
// times in IST regardless of the admin's device timezone.
function istHm(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}
function istToIso(workDate: string, hm: string): string {
  return new Date(`${workDate}T${hm}:00+05:30`).toISOString();
}

export function AttendancePreviewModal({
  from,
  to,
  canEdit,
  onClose,
}: {
  from: string;
  to: string;
  canEdit: boolean;
  onClose: () => void;
}) {
  const [data, setData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await api<{ data: ReportData }>(
        `/admin/attendance/report.json?from=${from}&to=${to}`,
      );
      setData(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load the report");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Download the real PDF — opens the server report.html (which reflects
  // any edits, since it reads live data). The report carries its own
  // "Download PDF" / Browser-print buttons.
  function downloadPdf() {
    const base = process.env.NEXT_PUBLIC_API_BASE || "/api/v1";
    const token =
      typeof window !== "undefined"
        ? localStorage.getItem("payroll_token")
        : null;
    const slug =
      typeof window !== "undefined"
        ? localStorage.getItem("payroll_company_slug")
        : null;
    fetch(
      `${base}/admin/attendance/report.html?type=summary&from=${from}&to=${to}`,
      {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(slug ? { "X-Company-Slug": slug } : {}),
        },
      },
    )
      .then((res) => res.text())
      .then((html) => {
        const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        window.open(url, "_blank");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      })
      .catch(() => {});
  }

  const TH = "px-2.5 py-2 text-left font-semibold whitespace-nowrap";
  const TD = "px-2.5 py-2 whitespace-nowrap";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-900/60 backdrop-blur-sm p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Attendance preview
            </h3>
            <p className="truncate text-xs text-slate-500">
              {data?.company || "The Salad House"} · {from} to {to}
              {canEdit ? " — click a row to edit that person's days" : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={downloadPdf}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
            >
              <DownloadIcon className="h-3.5 w-3.5" strokeWidth={2} /> Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-white dark:text-slate-900 hover:opacity-90"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} /> Close
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {loading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : err ? (
            <p className="text-sm text-rose-600 dark:text-rose-400">{err}</p>
          ) : data ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-[13px] min-w-[1000px]">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-2 py-2" />
                    <th className={TH}>Code</th>
                    <th className={TH}>Name</th>
                    <th className={TH}>Team</th>
                    <th className={TH}>Worked</th>
                    <th className={TH}>Half</th>
                    <th className={TH}>Absent</th>
                    <th className={TH}>Leaves</th>
                    <th className={TH}>Pending</th>
                    <th className={TH}>Late</th>
                    <th className={TH}>Hours</th>
                    <th className={TH}>Avg In</th>
                    <th className={TH}>WD</th>
                    <th className={TH}>Att %</th>
                    <th className={TH}>Net %</th>
                    <th className={TH}>Total Leaves</th>
                    <th className={TH}>Total L+A</th>
                  </tr>
                </thead>
                <tbody>
                  {data.summary.map((row) => (
                    <PreviewRow
                      key={row.employee_id}
                      row={row}
                      from={from}
                      to={to}
                      canEdit={canEdit}
                      expanded={expanded === row.employee_id}
                      onToggle={() =>
                        setExpanded(
                          expanded === row.employee_id ? null : row.employee_id,
                        )
                      }
                      onChanged={() => void load()}
                      tdClass={TD}
                    />
                  ))}
                  {data.summary.length === 0 && (
                    <tr>
                      <td
                        colSpan={17}
                        className="px-3 py-6 text-center text-sm text-slate-500"
                      >
                        No employees in this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PreviewRow({
  row,
  from,
  to,
  canEdit,
  expanded,
  onToggle,
  onChanged,
  tdClass,
}: {
  row: SummaryRow;
  from: string;
  to: string;
  canEdit: boolean;
  expanded: boolean;
  onToggle: () => void;
  onChanged: () => void;
  tdClass: string;
}) {
  return (
    <>
      <tr
        className={`border-t border-slate-100 dark:border-slate-800/60 ${
          canEdit ? "cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40" : ""
        } ${expanded ? "bg-indigo-50/50 dark:bg-indigo-950/20" : ""}`}
        onClick={canEdit ? onToggle : undefined}
      >
        <td className="px-2 py-2 text-slate-400">
          {canEdit &&
            (expanded ? (
              <ChevronDown className="h-4 w-4" strokeWidth={2} />
            ) : (
              <ChevronRight className="h-4 w-4" strokeWidth={2} />
            ))}
        </td>
        <td className={`${tdClass} font-mono text-xs text-slate-500`}>
          {row.employee_code}
        </td>
        <td className={`${tdClass} font-medium text-slate-900 dark:text-slate-100`}>
          {row.name || row.employee_code}
          {row.status !== "active" && (
            <span className="ml-1 rounded bg-amber-100 dark:bg-amber-950/50 px-1 text-[10px] uppercase text-amber-700 dark:text-amber-300">
              {row.status}
            </span>
          )}
        </td>
        <td className={tdClass}>{shiftLabel(row.shift)}</td>
        <td className={`${tdClass} tabular-nums`}>{row.days_worked}</td>
        <td className={`${tdClass} tabular-nums`}>{row.half_days}</td>
        <td className={`${tdClass} tabular-nums`}>{row.absences}</td>
        <td className={`${tdClass} tabular-nums`}>{row.approved_leaves}</td>
        <td className={`${tdClass} tabular-nums`}>{row.pending_leaves}</td>
        <td className={`${tdClass} tabular-nums`}>{row.late_marks}</td>
        <td className={`${tdClass} tabular-nums`}>{fmtHours(row.total_hours)}</td>
        <td className={tdClass}>{row.avg_check_in_ist || "—"}</td>
        <td className={`${tdClass} tabular-nums`}>{row.working_days}</td>
        <td className={`${tdClass} tabular-nums`}>{pct(row.attendance_pct)}</td>
        <td className={`${tdClass} tabular-nums`}>{pct(row.net_pct)}</td>
        <td className={`${tdClass} tabular-nums`}>{row.total_leaves}</td>
        <td className={`${tdClass} tabular-nums font-medium text-slate-900 dark:text-slate-100`}>{row.leave_plus_absent}</td>
      </tr>
      {expanded && canEdit && (
        <tr>
          <td
            colSpan={17}
            className="bg-slate-50 dark:bg-slate-900/40 p-0 border-t border-slate-100 dark:border-slate-800/60"
          >
            <EmployeeDays
              employeeId={row.employee_id}
              name={row.name || row.employee_code}
              from={from}
              to={to}
              onChanged={onChanged}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function EmployeeDays({
  employeeId,
  name,
  from,
  to,
  onChanged,
}: {
  employeeId: number;
  name: string;
  from: string;
  to: string;
  onChanged: () => void;
}) {
  const [logs, setLogs] = useState<DayLog[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<DayLog | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ data: DayLog[] }>(
        `/attendance/logs?employee_id=${employeeId}&from=${from}&to=${to}`,
      );
      setLogs(
        [...r.data].sort((a, b) => (a.work_date < b.work_date ? 1 : -1)),
      );
    } catch {
      setLogs([]);
    }
  }, [employeeId, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  async function refresh() {
    await load();
    onChanged();
  }

  async function clearDay(l: DayLog) {
    if (
      !window.confirm(
        `Clear ${name}'s attendance record for ${l.work_date}? They go back to un-marked.`,
      )
    )
      return;
    setBusy(l.work_date);
    try {
      await api("/admin/attendance/delete-mark", {
        method: "POST",
        body: { employee_id: employeeId, date: l.work_date },
      });
      await refresh();
    } catch {
      window.alert("Couldn't clear the record.");
    } finally {
      setBusy(null);
    }
  }

  async function setStatus(l: DayLog, status: "present" | "half_day" | "absent") {
    setBusy(l.work_date);
    try {
      await api("/admin/attendance/mark", {
        method: "POST",
        body: { date: l.work_date, entries: [{ employee_id: employeeId, status, reason: null }] },
      });
      await refresh();
    } catch {
      window.alert("Couldn't update the status.");
    } finally {
      setBusy(null);
    }
  }

  const statusPill: Record<string, string> = {
    approved: "bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300",
    half_day: "bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300",
    absent: "bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300",
    pending: "bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300",
  };

  return (
    <div className="px-4 py-3">
      {logs === null ? (
        <p className="text-xs text-slate-500">Loading days…</p>
      ) : logs.length === 0 ? (
        <p className="text-xs text-slate-500">
          No attendance records for {name} in this period. (Mark new days on the
          roll-call above.)
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-xs min-w-[640px]">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-[10px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-2.5 py-1.5 text-left">Date</th>
                <th className="px-2.5 py-1.5 text-left">In</th>
                <th className="px-2.5 py-1.5 text-left">Out</th>
                <th className="px-2.5 py-1.5 text-left">Hours</th>
                <th className="px-2.5 py-1.5 text-left">Status</th>
                <th className="px-2.5 py-1.5 text-right">Edit</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr
                  key={l.id}
                  className="border-t border-slate-100 dark:border-slate-800/60"
                >
                  <td className="px-2.5 py-1.5 whitespace-nowrap font-medium">
                    {fmtDate(l.work_date)}
                  </td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap">
                    {fmtTime(l.check_in_at)}
                  </td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap">
                    {fmtTime(l.check_out_at)}
                  </td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums">
                    {fmtHours(l.hours)}
                  </td>
                  <td className="px-2.5 py-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                        statusPill[l.review_status || "approved"] || statusPill.approved
                      }`}
                    >
                      {l.review_status || "approved"}
                    </span>
                  </td>
                  <td className="px-2.5 py-1.5">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditTarget(l)}
                        disabled={busy === l.work_date}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                        title="Edit check-in / check-out time"
                      >
                        <Pencil className="h-3 w-3" strokeWidth={2} /> Time
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatus(l, "present")}
                        disabled={busy === l.work_date}
                        className="rounded border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        P
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatus(l, "half_day")}
                        disabled={busy === l.work_date}
                        className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 disabled:opacity-50"
                      >
                        H
                      </button>
                      <button
                        type="button"
                        onClick={() => setStatus(l, "absent")}
                        disabled={busy === l.work_date}
                        className="rounded border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50"
                      >
                        A
                      </button>
                      <button
                        type="button"
                        onClick={() => clearDay(l)}
                        disabled={busy === l.work_date}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                        title="Clear this record (un-mark)"
                      >
                        <X className="h-3 w-3" strokeWidth={2} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editTarget && (
        <EditTimeModal
          log={editTarget}
          name={name}
          onClose={() => setEditTarget(null)}
          onSaved={() => {
            setEditTarget(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function EditTimeModal({
  log,
  name,
  onClose,
  onSaved,
}: {
  log: DayLog;
  name: string;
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Edit time — {name}
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {fmtDate(log.work_date)} — times are IST. Hours recompute
          automatically and apply everywhere.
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
          Leave check-out blank to mark the day as still open.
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
