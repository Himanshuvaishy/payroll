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
type Application = { id: string; status: string; inserted_at?: string };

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
    <div className="space-y-6">
      {/* Hero */}
      <section className="rounded-2xl border border-indigo-200 dark:border-indigo-900/50 bg-gradient-to-br from-indigo-50 via-white to-purple-50 dark:from-indigo-950/40 dark:via-slate-900 dark:to-purple-950/40 p-6 sm:p-7 shadow-sm">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">
              Hi {firstName} 👋
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Manage job posts, candidates, interviews, and offers in one place.
            </p>
          </div>
          <Link
            href="/ats/employer/jobs/new"
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-semibold shadow-sm transition whitespace-nowrap"
          >
            + Post a new job
          </Link>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-3 text-xs text-amber-800 dark:text-amber-300">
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
          sublabel={stats.draftJobs > 0 ? `+${stats.draftJobs} draft` : undefined}
          href="/ats/employer/jobs"
          tone="emerald"
        />
        <StatTile
          icon="👥"
          label="Total applicants"
          value={stats.totalApplicants}
          href="/ats/employer/applicants"
          tone="indigo"
        />
        <StatTile
          icon="📋"
          label="In pipeline"
          value={stats.inPipeline}
          href="/ats/employer/pipeline"
          tone="amber"
        />
        <StatTile
          icon="✅"
          label="Joined"
          value={stats.joined}
          sublabel="Onboarded to payroll"
          tone="purple"
        />
        <StatTile
          icon="🎯"
          label="Interviews"
          value={0}
          sublabel="this week"
          href="/ats/employer/interviews"
          tone="slate"
        />
      </section>

      {/* Quick actions */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <ActionCard
          href="/ats/employer/jobs/new"
          icon="✨"
          title="Post a job"
          subtitle="Create a new opening"
        />
        <ActionCard
          href="/ats/employer/applicants"
          icon="🔍"
          title="Review applicants"
          subtitle="Move them through the pipeline"
        />
        <ActionCard
          href="/ats/employer/interviews"
          icon="📅"
          title="Schedule interview"
          subtitle="Book a slot with a candidate"
        />
        <ActionCard
          href="/ats/jobs"
          icon="🌐"
          title="Public job board"
          subtitle="See what candidates see"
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
            {recent.map((a) => (
              <li key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                <Link
                  href={`/ats/employer/applicants/${a.id}`}
                  className="flex-1 text-sm text-slate-800 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition truncate"
                >
                  Application {a.id.slice(0, 8)}…
                </Link>
                <StatusPill status={a.status} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const TONE_CLASSES: Record<string, string> = {
  emerald:
    "from-emerald-50 to-white dark:from-emerald-950/30 dark:to-slate-900 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/50",
  indigo:
    "from-indigo-50 to-white dark:from-indigo-950/30 dark:to-slate-900 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-900/50",
  amber:
    "from-amber-50 to-white dark:from-amber-950/30 dark:to-slate-900 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/50",
  purple:
    "from-purple-50 to-white dark:from-purple-950/30 dark:to-slate-900 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/50",
  slate:
    "from-slate-50 to-white dark:from-slate-800/40 dark:to-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800",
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
  const classes = TONE_CLASSES[tone];
  const inner = (
    <div
      className={`rounded-xl border bg-gradient-to-br ${classes} p-4 transition hover:shadow-sm`}
    >
      <div className="text-xl">{icon}</div>
      <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100">
        {value}
      </div>
      <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-0.5">
        {label}
      </div>
      {sublabel && (
        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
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
  external,
}: {
  href: string;
  icon: string;
  title: string;
  subtitle: string;
  external?: boolean;
}) {
  const className =
    "block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-sm transition";
  const body = (
    <>
      <div className="text-xl">{icon}</div>
      <div className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        {title} {external && <span className="text-slate-400">↗</span>}
      </div>
      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        {subtitle}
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
    interview: "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300",
    offered: "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300",
    accepted:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300",
    hired:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300",
    joined: "bg-emerald-600 text-white",
    rejected: "bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300",
    withdrawn: "bg-slate-100 dark:bg-slate-800 text-slate-500",
  };
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${map[status] || "bg-slate-100 text-slate-700"}`}
    >
      {status}
    </span>
  );
}
