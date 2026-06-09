"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type AuthMe = {
  id: string;
  phone: string;
  name: string | null;
  roles: string[];
  active_role: string | null;
};

type Job = { id: string; status: string };
type Application = {
  id: string;
  status: string;
  inserted_at?: string;
  // The applicants endpoint returns the joined candidate + job so the
  // Recent applicants widget can show "Bindla Prudhvi Charan · Commis
  // Chef" instead of opaque UUID stubs. Fields were on the wire all
  // along, just not declared here — Himanshu 2026-06-09.
  candidate?: { id: string; name?: string | null; phone?: string | null };
  job?: { id: string; title?: string | null };
};

// Humanized stage labels — keep in sync with /ats/employer/pipeline's
// stageDisplayLabel. Repeated here instead of imported because the
// pipeline file is a client component with many other deps; copying
// 12 lines is lighter than dragging the whole module graph.
const STAGE_LABELS: Record<string, string> = {
  applied: "Applied",
  shortlisted: "Shortlisted",
  trial_scheduled: "Trial Scheduled",
  interview: "Trial Scheduled",
  offered: "Offered",
  accepted: "Accepted",
  hired: "Hired",
  joined: "Joined",
  rejected: "Rejected",
  no_show_for_trial: "No Show for Trial",
  rejected_post_trial: "Rejected Post Trial",
  on_hold: "Onhold",
  withdrawn: "Withdrawn",
  no_show: "No Show",
};

type Stats = {
  publishedJobs: number;
  draftJobs: number;
  totalApplicants: number;
  inPipeline: number;   // applied / shortlisted / interview / offered / accepted
  joined: number;        // status="joined"
};

const EMPTY_STATS: Stats = {
  publishedJobs: 0,
  draftJobs: 0,
  totalApplicants: 0,
  inPipeline: 0,
  joined: 0,
};

const PIPELINE_STATUSES = new Set([
  "applied",
  "shortlisted",
  "interview",
  "offered",
  "accepted",
  "hired",
]);

export default function AtsDashboardPage() {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [recent, setRecent] = useState<Application[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: AuthMe }>("/ats/auth/me")
      .then((r) => setMe(r.user))
      .catch((e) => setError(e?.body?.error || "Could not load ATS profile"));

    Promise.all([
      api<{ data: Job[] }>("/ats/employer/jobs").catch(() => ({ data: [] as Job[] })),
      api<{ data: Application[] }>("/ats/employer/applicants").catch(
        () => ({ data: [] as Application[] }),
      ),
    ]).then(([jobsRes, appsRes]) => {
      const jobs = jobsRes.data || [];
      const apps = appsRes.data || [];

      setStats({
        publishedJobs: jobs.filter((j) => j.status === "published").length,
        draftJobs: jobs.filter((j) => j.status === "draft").length,
        totalApplicants: apps.length,
        inPipeline: apps.filter((a) => PIPELINE_STATUSES.has(a.status)).length,
        joined: apps.filter((a) => a.status === "joined").length,
      });

      // 5 most recent applications, newest first
      setRecent(
        [...apps]
          .sort((a, b) =>
            (b.inserted_at || "").localeCompare(a.inserted_at || ""),
          )
          .slice(0, 5),
      );
    });
  }, []);

  const firstName = me?.name?.split(" ")[0] || "there";

  return (
    <div className="space-y-3">
      {/* Hero — compacted per Divya 2026-06-09. Greeting + CTA on one
          tight row instead of the previous tall hero block. */}
      <section className="rounded-xl border border-indigo-200 dark:border-indigo-900/50 bg-gradient-to-r from-indigo-50 via-white to-purple-50 dark:from-indigo-950/40 dark:via-slate-900 dark:to-purple-950/40 px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
              Hi {firstName} 👋
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Manage jobs, candidates, interviews & offers.
            </p>
          </div>
          <Link
            href="/ats/employer/jobs/new"
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition whitespace-nowrap"
          >
            + Post a new job
          </Link>
        </div>

        {error && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
            ⚠ {error}. Toggle back to Payroll and try again.
          </div>
        )}
      </section>

      {/* Live stat tiles */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <StatTile
          icon="💼"
          label="Open jobs"
          value={stats.publishedJobs}
          sublabel={stats.draftJobs > 0 ? `+${stats.draftJobs} draft` : "currently published"}
          href="/ats/employer/jobs"
          tone="emerald"
        />
        <StatTile
          icon="👥"
          label="Total applicants"
          value={stats.totalApplicants}
          sublabel="across all jobs"
          href="/ats/employer/applicants"
          tone="indigo"
        />
        <StatTile
          icon="📋"
          label="In pipeline"
          value={stats.inPipeline}
          sublabel="actively progressing"
          href="/ats/employer/pipeline"
          tone="amber"
        />
        <StatTile
          icon="✅"
          label="Joined"
          value={stats.joined}
          sublabel="onboarded to payroll"
          tone="purple"
        />
        <StatTile
          icon="🎯"
          label="Interviews"
          value={0}
          sublabel="this week"
          href="/ats/employer/interviews"
          tone="rose"
        />
      </section>

      {/* Quick actions */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ActionCard
          href="/ats/employer/jobs/new"
          icon="✨"
          title="Post a job"
          subtitle="Create a new opening"
          accent="indigo"
        />
        <ActionCard
          href="/ats/employer/applicants"
          icon="🔍"
          title="Review applicants"
          subtitle="Move them through the pipeline"
          accent="amber"
        />
        <ActionCard
          href="/ats/employer/interviews"
          icon="📅"
          title="Schedule interview"
          subtitle="Book a slot with a candidate"
          accent="rose"
        />
        <ActionCard
          href="/ats/jobs"
          icon="🌐"
          title="Public job board"
          subtitle="See what candidates see"
          accent="emerald"
          external
        />
      </section>

      {/* Recent applicants */}
      {recent.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent applicants
            </h2>
            <Link
              href="/ats/employer/applicants"
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View all →
            </Link>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {recent.map((a) => {
              const name = a.candidate?.name?.trim() || "(no name)";
              const jobTitle = a.job?.title?.trim();
              return (
                <li key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                  <Link
                    href={`/ats/employer/applicants/${a.id}`}
                    className="flex-1 min-w-0 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
                  >
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                      {name}
                    </div>
                    {jobTitle && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {jobTitle}
                      </div>
                    )}
                  </Link>
                  <StatusPill status={a.status} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

// Bigger, more impactful palette — saturated icon chips + softer card
// backgrounds. Each tone owns its `iconBg` (icon chip background +
// border), `cardBg` (gradient body), and `accent` (left-edge bar) so
// the dashboard feels color-coded at a glance instead of a wall of
// indigo. Himanshu 2026-06-08 — make Joined / Interviews "look
// bigger and beautiful".
const TONE_CLASSES: Record<
  string,
  { iconBg: string; cardBg: string; accent: string; sublabel: string }
> = {
  emerald: {
    iconBg:
      "bg-emerald-100 dark:bg-emerald-900/40 border-emerald-200 dark:border-emerald-800",
    cardBg:
      "from-emerald-50/80 via-white to-white dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 border-emerald-200/70 dark:border-emerald-900/40",
    accent: "bg-emerald-500",
    sublabel: "text-emerald-700 dark:text-emerald-400",
  },
  indigo: {
    iconBg:
      "bg-indigo-100 dark:bg-indigo-900/40 border-indigo-200 dark:border-indigo-800",
    cardBg:
      "from-indigo-50/80 via-white to-white dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 border-indigo-200/70 dark:border-indigo-900/40",
    accent: "bg-indigo-500",
    sublabel: "text-indigo-700 dark:text-indigo-400",
  },
  amber: {
    iconBg:
      "bg-amber-100 dark:bg-amber-900/40 border-amber-200 dark:border-amber-800",
    cardBg:
      "from-amber-50/80 via-white to-white dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 border-amber-200/70 dark:border-amber-900/40",
    accent: "bg-amber-500",
    sublabel: "text-amber-700 dark:text-amber-400",
  },
  purple: {
    iconBg:
      "bg-purple-100 dark:bg-purple-900/40 border-purple-200 dark:border-purple-800",
    cardBg:
      "from-purple-50/80 via-white to-white dark:from-purple-950/30 dark:via-slate-900 dark:to-slate-900 border-purple-200/70 dark:border-purple-900/40",
    accent: "bg-purple-500",
    sublabel: "text-purple-700 dark:text-purple-400",
  },
  rose: {
    iconBg: "bg-rose-100 dark:bg-rose-900/40 border-rose-200 dark:border-rose-800",
    cardBg:
      "from-rose-50/80 via-white to-white dark:from-rose-950/30 dark:via-slate-900 dark:to-slate-900 border-rose-200/70 dark:border-rose-900/40",
    accent: "bg-rose-500",
    sublabel: "text-rose-700 dark:text-rose-400",
  },
};

function StatTile({
  icon,
  label,
  value,
  sublabel,
  href,
  tone,
}: {
  icon: string;
  label: string;
  value: number;
  sublabel?: string;
  href?: string;
  tone: keyof typeof TONE_CLASSES;
}) {
  const palette = TONE_CLASSES[tone];
  const inner = (
    <div
      className={`group relative overflow-hidden rounded-xl border bg-gradient-to-br ${palette.cardBg} p-3 sm:p-3.5 shadow-sm transition duration-200 hover:shadow-md hover:-translate-y-0.5`}
    >
      {/* Accent bar on the left edge */}
      <div className={`absolute left-0 top-0 h-full w-1 ${palette.accent}`} />

      {/* Icon chip + value on one row for compact density */}
      <div className="flex items-center gap-2.5">
        <div
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${palette.iconBg} text-base shadow-sm`}
        >
          {icon}
        </div>
        <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums leading-none">
          {value}
        </div>
      </div>

      <div className="mt-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
        {label}
      </div>

      {sublabel && (
        <div className={`mt-0.5 text-[10px] font-medium ${palette.sublabel}`}>
          {sublabel}
        </div>
      )}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {inner}
    </Link>
  ) : (
    inner
  );
}

function ActionCard({
  href,
  icon,
  title,
  subtitle,
  accent,
  external,
}: {
  href: string;
  icon: string;
  title: string;
  subtitle: string;
  accent: keyof typeof TONE_CLASSES;
  external?: boolean;
}) {
  const palette = TONE_CLASSES[accent];
  const className =
    "group flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-md hover:-translate-y-0.5 transition duration-200";
  const body = (
    <>
      <div
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${palette.iconBg} text-lg shadow-sm group-hover:scale-105 transition`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
          {title} {external && <span className="text-slate-400 text-xs">↗</span>}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
          {subtitle}
        </div>
      </div>
    </>
  );

  if (external) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={className}>
        {body}
      </a>
    );
  }
  return (
    <Link href={href} className={className}>
      {body}
    </Link>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    applied: "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300",
    shortlisted: "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300",
    trial_scheduled:
      "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
    interview: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
    offered: "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300",
    accepted:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300",
    hired:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300",
    joined: "bg-emerald-600 text-white",
    rejected: "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
    no_show_for_trial:
      "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
    rejected_post_trial:
      "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
    no_show: "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
    on_hold: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
    withdrawn: "bg-slate-100 dark:bg-slate-800 text-slate-500",
  };
  // Humanize the wire enum (e.g. "no_show_for_trial" → "No Show for Trial")
  // so the dashboard reads like English, not a database column dump.
  const label = STAGE_LABELS[status] || status.replace(/_/g, " ");
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${map[status] || "bg-slate-100 text-slate-700"}`}
    >
      {label}
    </span>
  );
}
