"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong } from "@/lib/dates";

type Application = {
  id: string;
  status: string;
  inserted_at?: string;
  status_updated_at?: string | null;
  job?: { id: string; title: string; slug: string; company?: { name: string } | null } | null;
};

type AuthUser = { name: string | null; phone: string };

const STATUS_BADGE: Record<string, string> = {
  applied: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  shortlisted: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  interview: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  offered: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  hired: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  joined: "bg-emerald-600 text-white",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  withdrawn: "bg-slate-100 text-slate-500",
};

export default function CandidateDashboardPage() {
  const [apps, setApps] = useState<Application[]>([]);
  const [me, setMe] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<{ user: AuthUser }>("/ats/auth/me"),
      api<{ data: Application[] }>("/ats/candidate/applications"),
    ])
      .then(([meRes, appsRes]) => {
        setMe(meRes.user);
        setApps(appsRes.data || []);
      })
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setError(err?.body?.error || err?.message || "Could not load your dashboard");
      })
      .finally(() => setLoading(false));
  }, []);

  const stats = {
    total: apps.length,
    pending: apps.filter((a) => ["applied", "shortlisted"].includes(a.status)).length,
    interview: apps.filter((a) => a.status === "interview").length,
    offered: apps.filter((a) => ["offered", "accepted", "hired", "joined"].includes(a.status)).length,
    rejected: apps.filter((a) => a.status === "rejected").length,
  };

  const latest = [...apps]
    .sort((a, b) => (b.inserted_at || "").localeCompare(a.inserted_at || ""))
    .slice(0, 3);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Hi {me?.name || "there"}, welcome back
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Here's a quick summary of your applications.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : (
        <>
          {/* Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <StatTile label="Total" value={stats.total} tone="slate" />
            <StatTile label="Pending" value={stats.pending} tone="amber" />
            <StatTile label="Interview" value={stats.interview} tone="indigo" />
            <StatTile label="Offered" value={stats.offered} tone="emerald" />
            <StatTile label="Rejected" value={stats.rejected} tone="rose" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Recent applications */}
            <div className="lg:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Latest applications
                </h2>
                <Link
                  href="/ats/candidate/applications"
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  View all →
                </Link>
              </div>
              {latest.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  You haven't applied to anything yet.{" "}
                  <Link href="/ats/jobs" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                    Browse open roles →
                  </Link>
                </p>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                  {latest.map((a) => (
                    <li key={a.id} className="py-3 first:pt-0 last:pb-0">
                      <Link
                        href={`/ats/candidate/applications/${a.id}`}
                        className="flex items-center justify-between gap-3 hover:opacity-80 transition"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {a.job?.title || "—"}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {a.job?.company?.name || ""}
                            {a.inserted_at && ` · applied ${formatDateLong(a.inserted_at)}`}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_BADGE[a.status] || "bg-slate-100 text-slate-700"}`}
                        >
                          {a.status}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Browse jobs CTA */}
            <Link
              href="/ats/jobs"
              className="block rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/20 p-5 hover:bg-indigo-100 dark:hover:bg-indigo-900/30 transition"
            >
              <div className="text-2xl">💼</div>
              <div className="mt-3 text-sm font-semibold text-indigo-900 dark:text-indigo-200">
                Browse new openings
              </div>
              <p className="mt-1 text-xs text-indigo-800 dark:text-indigo-300">
                Find more roles that match your skills and apply with one tap.
              </p>
              <div className="mt-3 text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                See all jobs →
              </div>
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

const TILE_TONES: Record<string, string> = {
  slate: "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100",
  amber: "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 text-amber-900 dark:text-amber-200",
  indigo: "border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-900 dark:text-indigo-200",
  emerald: "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-900 dark:text-emerald-200",
  rose: "border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/20 text-rose-900 dark:text-rose-200",
};

function StatTile({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`rounded-lg border p-4 ${TILE_TONES[tone] || TILE_TONES.slate}`}>
      <div className="text-xs font-semibold uppercase tracking-wider opacity-70">{label}</div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
    </div>
  );
}
