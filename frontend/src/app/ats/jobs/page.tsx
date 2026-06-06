"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

type Job = {
  id: string;
  title: string;
  slug: string;
  role_type?: string | null;
  hiring_type?: string | null;
  location_text?: string | null;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_period?: string | null;
  openings?: number | null;
  application_deadline?: string | null;
  company?: { id: number; name: string; logo_url?: string | null } | null;
  city?: { id: number; name: string } | null;
};

function formatSalary(j: Job): string | null {
  if (!j.salary_min && !j.salary_max) return null;
  const fmt = (n: number) =>
    n >= 100000 ? `${(n / 100000).toFixed(n % 100000 ? 1 : 0)}L` : `${(n / 1000).toFixed(0)}k`;
  const period = j.salary_period === "year" ? "/yr" : j.salary_period === "month" ? "/mo" : "";
  if (j.salary_min && j.salary_max) return `₹${fmt(j.salary_min)}–₹${fmt(j.salary_max)}${period}`;
  if (j.salary_min) return `₹${fmt(j.salary_min)}+${period}`;
  return `up to ₹${fmt(j.salary_max!)}${period}`;
}

export default function PublicJobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setLoading(true);
    setError(null);
    api<{ data: Job[] }>("/ats/jobs", { auth: false })
      .then((r) => setJobs(r.data || []))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setError(err?.body?.error || err?.message || "Could not load jobs");
      })
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter(
      (j) =>
        j.title.toLowerCase().includes(q) ||
        (j.company?.name || "").toLowerCase().includes(q) ||
        (j.location_text || "").toLowerCase().includes(q)
    );
  }, [jobs, search]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100">
          Find your next role
        </h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Browse open positions across our partner kitchens, restaurants, and back-office teams.
        </p>
      </div>

      <div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by job title, company, or location…"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-4xl">💼</div>
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            {search
              ? `No openings match "${search}".`
              : "No open positions right now. Check back soon!"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((j) => {
            const salary = formatSalary(j);
            return (
              <Link
                key={j.id}
                href={`/ats/jobs/${j.slug}`}
                className="block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-sm transition"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {j.title}
                    </div>
                    {j.company?.name && (
                      <div className="mt-1 text-sm text-slate-600 dark:text-slate-400 truncate">
                        {j.company.name}
                      </div>
                    )}
                  </div>
                  {j.role_type && (
                    <span className="shrink-0 rounded-full bg-indigo-50 dark:bg-indigo-900/30 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 capitalize">
                      {j.role_type.replace(/_/g, " ")}
                    </span>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  {(j.location_text || j.city?.name) && (
                    <span>📍 {j.location_text || j.city?.name}</span>
                  )}
                  {salary && <span>💰 {salary}</span>}
                  {j.openings ? <span>👥 {j.openings} opening{j.openings === 1 ? "" : "s"}</span> : null}
                </div>

                <div className="mt-4 text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                  Apply →
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
