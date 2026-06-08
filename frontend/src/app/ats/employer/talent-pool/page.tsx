"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { getAtsToken } from "@/lib/api";

type Candidate = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  college: string | null;
  resume_url: string | null;
  inserted_at: string;
  // Number of non-withdrawn applications this candidate already has.
  // Drives the "in pipeline" chip on the list row — sourced candidates
  // without any application yet show no chip; already-applied
  // candidates get a chip so HR can tell them apart at a glance.
  active_applications: number;
};

/**
 * Sourced-candidates list. Everyone imported via /ats/employer/import
 * (drag-drop bulk resume upload) lands here until they're explicitly
 * added to a job's pipeline. The import success card's "Open profile"
 * button deep-links here with ?candidate=<id> so HR can verify what
 * landed and edit any wrong fields before pushing to a job.
 */
function TalentPoolInner() {
  const params = useSearchParams();
  const highlight = params.get("candidate");

  const [rows, setRows] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setErr(null);
      try {
        const base =
          process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
          "/api/ats";
        const r = await fetch(`${base}/employer/talent-pool`, {
          headers: { authorization: `Bearer ${getAtsToken() || ""}` },
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const body = (await r.json()) as { data: Candidate[] };
        setRows(body.data);
      } catch (e) {
        setErr((e as Error).message || "Couldn't load talent pool");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Talent pool
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Candidates whose resumes you&apos;ve imported but haven&apos;t added to a
            job yet. They&apos;ll appear in the{" "}
            <Link href="/ats/employer/applicants" className="text-indigo-600 dark:text-indigo-400 hover:underline">
              Applicants
            </Link>{" "}
            page only after you open one and click &quot;Add to a job&quot;.
          </p>
        </div>
        <Link
          href="/ats/employer/import"
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
        >
          📥 Import resumes
        </Link>
      </div>

      {loading && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          Loading…
        </div>
      )}

      {err && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {!loading && !err && rows.length === 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          Nothing here yet — head to{" "}
          <Link
            href="/ats/employer/import"
            className="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Import resumes
          </Link>{" "}
          to drop your first batch of PDFs.
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2">Candidate</th>
                <th className="px-4 py-2">Phone</th>
                <th className="px-4 py-2">Email</th>
                <th className="px-4 py-2">Education</th>
                <th className="px-4 py-2">Added</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className={`border-t border-slate-200 dark:border-slate-700/60 ${
                    highlight === r.id ? "bg-indigo-50 dark:bg-indigo-950/30" : ""
                  }`}
                >
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                    <div className="flex items-center gap-2">
                      <span>
                        {r.name || (
                          <span className="italic text-slate-400">(no name)</span>
                        )}
                      </span>
                      {r.active_applications > 0 && (
                        <span
                          className="inline-flex rounded-full bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
                          title="Already on at least one job's pipeline"
                        >
                          in pipeline · {r.active_applications}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {r.phone}
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    {r.email || <span className="italic text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                    {r.college || <span className="italic text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {new Date(r.inserted_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/ats/employer/talent-pool/${r.id}`}
                      className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function TalentPoolPage() {
  // useSearchParams needs a Suspense boundary in Next 15+. The page
  // chrome (header + intro) is fine to render outside Suspense — only
  // the inner list that reads `candidate=` from the URL needs it.
  return (
    <Suspense fallback={<div className="text-sm text-slate-500">Loading…</div>}>
      <TalentPoolInner />
    </Suspense>
  );
}
