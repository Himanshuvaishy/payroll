"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Application = {
  id: string;
  status: string;
  inserted_at?: string;
  job?: {
    id: string;
    title: string;
    slug: string;
    company?: { id: number; name: string } | null;
  } | null;
};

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

export default function MyApplicationsPage() {
  const [list, setList] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api<{ data: Application[] }>("/ats/candidate/applications")
      .then((r) => setList(r.data || []))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setError(err?.body?.error || err?.message || "Could not load your applications");
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">My applications</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Track the status of every role you've applied to.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-4xl">📋</div>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            You haven't applied to anything yet.
          </p>
          <Link
            href="/ats/jobs"
            className="mt-4 inline-block rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold transition"
          >
            Browse jobs →
          </Link>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="text-left px-4 py-3">Job</th>
                  <th className="text-left px-4 py-3">Company</th>
                  <th className="text-left px-4 py-3">Applied</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                {list.map((a) => (
                  <tr
                    key={a.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {a.job?.title || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {a.job?.company?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      {a.inserted_at ? new Date(a.inserted_at).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_BADGE[a.status] || "bg-slate-100 text-slate-700"}`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/ats/candidate/applications/${a.id}`}
                        className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Open →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {list.map((a) => (
              <Link
                key={a.id}
                href={`/ats/candidate/applications/${a.id}`}
                className="block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 hover:border-indigo-300 dark:hover:border-indigo-700 transition"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {a.job?.title || "—"}
                    </div>
                    {a.job?.company?.name && (
                      <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 truncate">
                        {a.job.company.name}
                      </div>
                    )}
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-500">
                      {a.inserted_at && `Applied ${new Date(a.inserted_at).toLocaleDateString()}`}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_BADGE[a.status] || "bg-slate-100 text-slate-700"}`}
                  >
                    {a.status}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
