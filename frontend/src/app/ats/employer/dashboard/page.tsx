"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getAtsToken } from "@/lib/api";

/**
 * ATS employer Dashboard — mirrors THN India's /employer/dashboard.
 * Headline stat cards + hiring funnel + applications-over-time +
 * top jobs + status mix + recent activity + this week's interviews,
 * all scoped to the employer's company and a 7d/30d/90d/All range.
 *
 * Data: GET /api/ats/employer/dashboard?range= (Thn.EmployerDashboard).
 * Charts are CSS bars — no chart lib dependency.
 *
 * Restored 2026-06-18 (was a redirect stub since 2026-06-10) and
 * rebuilt richer per Himanshu "bring dashboard back + implement THN's".
 */

type Overview = {
  range: string;
  stats: {
    active_jobs: number;
    total_jobs: number;
    applicants: number;
    applicants_prior: number | null;
    applicants_delta_pct: number | null;
    shortlisted: number;
    in_interview: number;
    hired: number;
  };
  funnel: { stage: string; label: string; count: number }[];
  status_mix: { status: string; count: number }[];
  applications_over_time: { date: string; count: number }[];
  top_jobs: { job_id: string; title: string; applicants: number }[];
  recent_activity: { candidate: string | null; job: string; status: string; at: string }[];
  upcoming_interviews: {
    candidate: string | null;
    job: string;
    at: string;
    mode: string | null;
  }[];
  upcoming_joinings: {
    candidate: string | null;
    job: string;
    joining_date: string;
    code: string | null;
  }[];
};

const RANGES: { key: string; label: string }[] = [
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "90d", label: "90d" },
  { key: "all", label: "All" },
];

const STATUS_LABEL: Record<string, string> = {
  applied: "Applied",
  shortlisted: "Shortlisted",
  trial_scheduled: "Trial scheduled",
  interview: "Trial scheduled",
  offered: "Offered",
  accepted: "Accepted",
  hired: "Hired",
  joined: "Joined",
  on_hold: "On hold",
  rejected: "Rejected",
  rejected_post_trial: "Rejected (post-trial)",
  no_show: "No show",
  no_show_for_trial: "No show (trial)",
  withdrawn: "Withdrawn",
};

const STATUS_DOT: Record<string, string> = {
  applied: "bg-slate-400",
  shortlisted: "bg-sky-500",
  trial_scheduled: "bg-amber-500",
  interview: "bg-amber-500",
  offered: "bg-violet-500",
  accepted: "bg-emerald-500",
  hired: "bg-emerald-600",
  joined: "bg-teal-600",
  on_hold: "bg-yellow-500",
  rejected: "bg-rose-500",
  rejected_post_trial: "bg-rose-600",
  no_show: "bg-rose-400",
  no_show_for_trial: "bg-rose-400",
  withdrawn: "bg-slate-500",
};

function atsBase() {
  return (
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats"
  );
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AtsDashboardPage() {
  const [range, setRange] = useState("30d");
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async (r: string) => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`${atsBase()}/employer/dashboard?range=${r}`, {
        headers: { authorization: `Bearer ${getAtsToken() || ""}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Failed (${res.status})`);
      setData(body.data as Overview);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(range);
  }, [load, range]);

  const s = data?.stats;

  const funnelMax = useMemo(
    () => Math.max(1, ...(data?.funnel || []).map((f) => f.count)),
    [data],
  );
  const overTimeMax = useMemo(
    () => Math.max(1, ...(data?.applications_over_time || []).map((p) => p.count)),
    [data],
  );

  return (
    <div className="mx-auto max-w-6xl">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Dashboard
        </h1>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                className={`rounded-md px-3 py-1 text-sm font-medium transition ${
                  range === r.key
                    ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <Link
            href="/ats/employer/jobs/new"
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500"
          >
            Post a job
          </Link>
        </div>
      </div>

      {err ? (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      ) : (
        <>
          {/* Stat cards */}
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <StatCard
              label="Active Jobs"
              value={s?.active_jobs}
              sub={`${s?.total_jobs ?? 0} total`}
              loading={loading}
            />
            <StatCard label="Shortlisted" value={s?.shortlisted} tone="sky" loading={loading} />
            <StatCard label="In Interview" value={s?.in_interview} tone="violet" loading={loading} />
            <StatCard label="Hired" value={s?.hired} tone="emerald" loading={loading} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Hiring funnel */}
            <Card title="Hiring funnel" subtitle="Where candidates stand now">
              {data && data.funnel.some((f) => f.count > 0) ? (
                <div className="space-y-2">
                  {data.funnel.map((f) => (
                    <div key={f.stage} className="flex items-center gap-3">
                      <span className="w-24 shrink-0 text-xs text-slate-500">
                        {f.label}
                      </span>
                      <div className="h-5 flex-1 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded bg-indigo-500/80"
                          style={{ width: `${(f.count / funnelMax) * 100}%` }}
                        />
                      </div>
                      <span className="w-8 shrink-0 text-right text-sm font-medium text-slate-700 dark:text-slate-200">
                        {f.count}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>No candidates in the pipeline yet.</Empty>
              )}
            </Card>

            {/* Applications over time */}
            <Card title="Applications over time" subtitle={`Daily · ${range}`}>
              {data && data.applications_over_time.length > 0 ? (
                <div className="flex h-32 items-end gap-0.5">
                  {data.applications_over_time.map((p) => (
                    <div
                      key={p.date}
                      className="group relative flex-1"
                      title={`${fmtDate(p.date)}: ${p.count}`}
                    >
                      <div
                        className="w-full rounded-t bg-emerald-500/70 group-hover:bg-emerald-500"
                        style={{ height: `${Math.max(4, (p.count / overTimeMax) * 120)}px` }}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>No applications in this range yet.</Empty>
              )}
            </Card>

            {/* Status mix */}
            <Card title="Status mix" subtitle="All candidates by current stage">
              {data && data.status_mix.length > 0 ? (
                <div className="space-y-1.5">
                  {data.status_mix.map((m) => (
                    <div key={m.status} className="flex items-center gap-2 text-sm">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          STATUS_DOT[m.status] || "bg-slate-400"
                        }`}
                      />
                      <span className="flex-1 text-slate-600 dark:text-slate-300">
                        {STATUS_LABEL[m.status] || m.status}
                      </span>
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {m.count}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>No data.</Empty>
              )}
            </Card>

            {/* This week's interviews */}
            <Card
              title="Upcoming interviews"
              subtitle="Next 30 days"
              action={
                <Link
                  href="/ats/employer/interviews"
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  View all →
                </Link>
              }
            >
              {data && data.upcoming_interviews.length > 0 ? (
                <ul className="space-y-2.5">
                  {data.upcoming_interviews.map((iv, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {iv.candidate || "Candidate"}
                        </div>
                        <div className="truncate text-xs text-slate-400">
                          {iv.job}
                          {iv.mode ? ` · ${iv.mode}` : ""}
                        </div>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-xs text-slate-500">
                        {fmtDateTime(iv.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>Nothing on the calendar.</Empty>
              )}
            </Card>

            {/* Upcoming joinings */}
            <Card title="Upcoming joinings" subtitle="Candidates joining soon">
              {data && data.upcoming_joinings.length > 0 ? (
                <ul className="space-y-2.5">
                  {data.upcoming_joinings.map((jn, i) => (
                    <li key={i} className="flex items-start justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-100">
                          {jn.candidate || "Candidate"}
                        </div>
                        <div className="truncate text-xs text-slate-400">
                          {jn.job}
                          {jn.code ? ` · ${jn.code}` : ""}
                        </div>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        {fmtDate(jn.joining_date)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No upcoming joinings.</Empty>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  subTone,
  tone,
  loading,
}: {
  label: string;
  value: number | undefined;
  sub?: string;
  subTone?: "up" | "down";
  tone?: "sky" | "violet" | "emerald";
  loading?: boolean;
}) {
  const valueColor =
    tone === "sky"
      ? "text-sky-600 dark:text-sky-400"
      : tone === "violet"
        ? "text-violet-600 dark:text-violet-400"
        : tone === "emerald"
          ? "text-emerald-600 dark:text-emerald-400"
          : "text-slate-900 dark:text-slate-100";
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </div>
      <div className={`mt-1 text-3xl font-bold ${valueColor}`}>
        {loading || value == null ? "—" : value}
      </div>
      {sub && (
        <div
          className={`mt-0.5 text-xs ${
            subTone === "up"
              ? "text-emerald-600 dark:text-emerald-400"
              : subTone === "down"
                ? "text-rose-600 dark:text-rose-400"
                : "text-slate-400"
          }`}
        >
          {sub}
        </div>
      )}
    </div>
  );
}

function Card({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="py-8 text-center text-sm text-slate-400">{children}</div>
  );
}
