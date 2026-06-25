"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PartyPopper } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

// Server payload — matches Payroll.Reports.late_coming_report/2.
type RecentLate = {
  work_date: string; // YYYY-MM-DD
  check_in_time_ist: string; // "HH:MM"
  minutes_late: number;
  reason: string | null;
  review_status: string;
};

type EmployeeRow = {
  employee_id: number;
  name: string;
  designation: string | null;
  department: string | null;
  shift: string | null;
  status: string;
  late_count: number;
  total_logged_days: number;
  late_rate_pct: number;
  total_late_minutes: number;
  avg_late_minutes: number;
  recent_lates: RecentLate[];
};

type Summary = {
  total_late_instances: number;
  total_late_minutes: number;
  avg_minutes_late: number;
  employees_with_lates: number;
  total_employees: number;
  worst_employee: { name: string; late_count: number } | null;
};

type ReportResponse = {
  period: { from: string; to: string };
  employees: EmployeeRow[];
  summary: Summary;
};

// Quick date helpers. We work in IST-local strings because the
// backend already normalises to IST dates; no need to drag a TZ lib.
function isoToday(): string {
  const now = new Date();
  // Convert UTC → IST (+5:30) by adding offset to a copy
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  return ist.toISOString().slice(0, 10);
}

function isoDaysAgo(n: number): string {
  const today = new Date(isoToday());
  today.setDate(today.getDate() - n);
  return today.toISOString().slice(0, 10);
}

function fmtDate(iso: string): string {
  // "2026-05-22" → "22 May"
  const [, m, d] = iso.split("-");
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${parseInt(d, 10)} ${months[parseInt(m, 10) - 1]}`;
}

// "1h 12m" / "23m" / "—" — for total_late_minutes display.
function fmtMinutes(m: number): string {
  if (!m) return "—";
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h > 0 ? `${h}h ${mm}m` : `${mm}m`;
}

// Quick-pick presets so the admin doesn't have to fiddle with date
// inputs for the common cases. "Last 30 days" matches the backend
// default so first paint reuses the same window.
const PRESETS = [
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "mtd", label: "This month", days: null as number | null }, // 1st → today
  { key: "all", label: "Last 90 days", days: 90 },
];

const TEAMS = ["all", "Kitchen", "Tech", "Ops", "HR"];

export default function LateReportPage() {
  const { me, loading: authLoading } = useAuth();
  // HR can view this report (read-only — there are no action buttons
  // on this page anyway). Added 2026-05-26 for Om's view-only access.
  const isAdmin =
    me?.role === "admin" || me?.role === "owner" || me?.role === "hr";

  const [from, setFrom] = useState<string>(isoDaysAgo(30));
  const [to, setTo] = useState<string>(isoToday());
  const [team, setTeam] = useState<string>("all");
  const [activePreset, setActivePreset] = useState<string | null>("30d");

  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      params.set("from", from);
      params.set("to", to);
      if (team && team !== "all") params.set("team", team);
      const res = await api<{ data: ReportResponse }>(
        `/admin/reports/late?${params}`,
      );
      setData(res.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, [from, to, team]);

  useEffect(() => {
    if (isAdmin) fetchReport();
  }, [isAdmin, fetchReport]);

  // Preset click: pin to-today, walk `from` back by N days OR set
  // from = first of this month. Avoid full controlled-form ceremony.
  const applyPreset = (key: string) => {
    const preset = PRESETS.find((p) => p.key === key);
    if (!preset) return;
    setActivePreset(key);
    const today = isoToday();
    setTo(today);
    if (preset.key === "mtd") {
      setFrom(today.slice(0, 8) + "01");
    } else if (preset.days !== null) {
      setFrom(isoDaysAgo(preset.days));
    }
  };

  // Manual edits to date inputs invalidate the active preset chip.
  const onFromChange = (v: string) => {
    setFrom(v);
    setActivePreset(null);
  };
  const onToChange = (v: string) => {
    setTo(v);
    setActivePreset(null);
  };

  // Single dataset prepared for table + cards. Already sorted by
  // late_count desc on the server, but if the admin switches the
  // sort column in the future, do it here.
  const rows = useMemo(() => data?.employees ?? [], [data]);

  if (authLoading) {
    return (
      <div className="p-4 text-[13px] text-slate-500">Loading…</div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="p-4">
        <PageHeader
          title="Late-coming report"
          subtitle="Only admins and owners can see this report."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4">
      <PageHeader
        title="Late-coming report"
        subtitle={`Per-employee late check-ins across the team, shift-override aware. Period ${fmtDate(from)} → ${fmtDate(to)}.`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              aria-label="Team filter"
            >
              {TEAMS.map((t) => (
                <option key={t} value={t}>
                  {t === "all" ? "All teams" : t}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Preset chips + free-form date inputs sit on the same row.
          Preset highlight reflects what's been chosen so a manual
          edit "unhighlights" the active chip. */}
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => applyPreset(p.key)}
            className={[
              "rounded-md border px-2.5 py-1 text-xs font-medium transition",
              activePreset === p.key
                ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-400/40"
                : "border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800",
            ].join(" ")}
          >
            {p.label}
          </button>
        ))}
        <span className="text-xs text-slate-500 dark:text-slate-400">·</span>
        <input
          type="date"
          value={from}
          max={to}
          onChange={(e) => onFromChange(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
        <span className="text-xs text-slate-500 dark:text-slate-400">→</span>
        <input
          type="date"
          value={to}
          min={from}
          max={isoToday()}
          onChange={(e) => onToChange(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {/* Summary tiles. Hidden when there's no data (avoids "—" wall).
          The "worst offender" tile was removed 2026-05-23 — calling out
          a single person by name on the headline felt too punitive for
          a workplace dashboard. The same info is one row away in the
          table below (sorted late-count desc by default), which gives
          context rather than a single shaming chip. */}
      {data && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SummaryTile
            label="Total late instances"
            value={data.summary.total_late_instances}
            tone="rose"
          />
          <SummaryTile
            label="Employees with lates"
            value={`${data.summary.employees_with_lates}/${data.summary.total_employees}`}
            tone="amber"
          />
          <SummaryTile
            label="Avg lateness"
            value={
              data.summary.avg_minutes_late
                ? `${data.summary.avg_minutes_late} min`
                : "—"
            }
            tone="indigo"
          />
        </div>
      )}

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {loading && !data && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-10 text-center text-[13px] text-slate-500 dark:text-slate-400">
          Loading…
        </div>
      )}

      {data && rows.length === 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-10 text-center text-[13px] text-slate-500 dark:text-slate-400">
          <PartyPopper className="mx-auto mb-2 h-4 w-4 text-slate-400" strokeWidth={2} />
          No employees found in this slice. Try a different team or a wider date range.
        </div>
      )}

      {data && rows.length > 0 && (
        <>
          {/* Desktop / tablet: data table. Hidden under sm so the
              mobile-card stack takes over and we don't horizontally
              scroll the table on phones. */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sm:block">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2">Employee</th>
                  <th className="px-3 py-2">Team</th>
                  <th className="px-3 py-2 text-right">Late</th>
                  <th className="px-3 py-2 text-right">of days</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Avg late</th>
                  <th className="px-3 py-2">Recent late dates</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.employee_id}
                    className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-3 py-2">
                      <Link
                        href={`/admin/employees/${r.employee_id}`}
                        className="font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-300"
                      >
                        {r.name}
                      </Link>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {r.designation || "—"} · shift {r.shift || "—"}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                      {r.department || "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <CountPill count={r.late_count} />
                    </td>
                    <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-400 tabular-nums">
                      {r.total_logged_days}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300 tabular-nums">
                      {r.late_rate_pct ? `${r.late_rate_pct.toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300 tabular-nums">
                      {r.avg_late_minutes ? `${r.avg_late_minutes} min` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <RecentDots recent={r.recent_lates} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile-card fallback under sm. One card per employee with
              the same data the table shows, vertically stacked so it
              never causes a horizontal scroll on a 360px phone. */}
          <div className="space-y-2 sm:hidden">
            {rows.map((r) => (
              <Link
                key={r.employee_id}
                href={`/admin/employees/${r.employee_id}`}
                className="block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                      {r.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {r.designation || "—"} · {r.department || "—"} · shift {r.shift || "—"}
                    </div>
                  </div>
                  <CountPill count={r.late_count} />
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <MiniStat label="Logged" value={r.total_logged_days} />
                  <MiniStat
                    label="Rate"
                    value={
                      r.late_rate_pct ? `${r.late_rate_pct.toFixed(1)}%` : "—"
                    }
                  />
                  <MiniStat
                    label="Avg min"
                    value={r.avg_late_minutes || "—"}
                  />
                </div>

                {r.recent_lates.length > 0 && (
                  <div className="mt-3 border-t border-slate-100 dark:border-slate-800 pt-2 text-xs text-slate-600 dark:text-slate-400">
                    Recent:{" "}
                    {r.recent_lates.slice(0, 3).map((l, i) => (
                      <span key={l.work_date}>
                        {i > 0 && ", "}
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {fmtDate(l.work_date)}
                        </span>{" "}
                        ({l.minutes_late}m)
                      </span>
                    ))}
                  </div>
                )}
              </Link>
            ))}
          </div>

          <p className="text-center text-xs text-slate-500 dark:text-slate-400">
            Total team lateness this period:{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {fmtMinutes(data.summary.total_late_minutes)}
            </span>
            . Tap a row to see the employee detail with reasons.
          </p>
        </>
      )}
    </div>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone: "rose" | "amber" | "indigo" | "slate";
}) {
  // Flat card; the tone is expressed only through the value text colour,
  // not a gradient fill (enterprise look).
  const valueTone = {
    rose: "text-rose-600 dark:text-rose-400",
    amber: "text-amber-600 dark:text-amber-400",
    indigo: "text-indigo-600 dark:text-indigo-400",
    slate: "text-slate-900 dark:text-slate-100",
  }[tone];

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${valueTone}`}>
        {value}
      </div>
    </div>
  );
}

function CountPill({ count }: { count: number }) {
  if (count === 0) {
    return (
      <span className="inline-flex items-center rounded-md bg-emerald-50 dark:bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-200">
        0
      </span>
    );
  }
  // Tiered colour signal: 1-2 amber (lapse), 3-5 orange (concerning),
  // 6+ rose (chronic). Borrowed from the late-marks colour ramp on
  // /admin/employees/[id].
  const tone =
    count >= 6
      ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-200"
      : count >= 3
      ? "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-200"
      : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-200";
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${tone}`}
    >
      {count}
    </span>
  );
}

function MiniStat({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </div>
      <div className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
        {value}
      </div>
    </div>
  );
}

// Tiny inline "calendar" — one dot per recent late date, the dot is
// tinted by minutes-late severity. Hovering shows the date + minutes.
// Keeps the table row compact while still telegraphing "when" + "how
// late". Falls back to "—" when there are no lates in the period.
function RecentDots({ recent }: { recent: RecentLate[] }) {
  if (!recent || recent.length === 0) {
    return <span className="text-xs text-slate-400">—</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {recent.map((l) => {
        const minutes = l.minutes_late;
        // Severity is carried by the solid dot colour; the badge itself
        // stays a neutral slate chip so the row reads calm.
        const tone =
          minutes >= 30
            ? "bg-rose-500"
            : minutes >= 15
            ? "bg-orange-500"
            : "bg-amber-500";
        return (
          <span
            key={l.work_date}
            title={`${fmtDate(l.work_date)} at ${l.check_in_time_ist} IST — ${minutes} min late${l.reason ? ` · ${l.reason}` : ""}`}
            className="inline-flex items-center gap-1 rounded-md bg-slate-50 dark:bg-slate-800/60 px-2 py-0.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${tone}`} />
            {fmtDate(l.work_date)}
          </span>
        );
      })}
    </div>
  );
}
