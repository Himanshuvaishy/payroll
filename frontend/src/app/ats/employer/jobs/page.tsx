"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "@/lib/api";
import { parseJdFile } from "@/lib/parse-jd";

type Job = {
  id: string;
  title: string;
  slug?: string | null;
  status: string;
  role_type?: string | null;
  hiring_type?: string | null;
  openings?: number | null;
  inserted_at?: string;
  published_at?: string | null;
  city?: { id: number; name: string } | null;
  department?: { id: number; name: string } | null;
  applicants_count?: number;
};

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
  { value: "closed", label: "Closed" },
];

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  published: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  closed: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  expired: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
};

export default function JobsListPage() {
  const [list, setList] = useState<Job[]>([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function onJdFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const fields = await parseJdFile(file);
      sessionStorage.setItem("jd_prefill", JSON.stringify(fields));
      router.push("/ats/employer/jobs/new");
    } catch (err) {
      window.alert((err as Error).message);
      setImporting(false);
    }
  }

  useEffect(() => {
    setLoading(true);
    setError(null);
    const q = status ? `?status=${status}` : "";
    api<{ data: Job[] }>(`/ats/employer/jobs${q}`)
      .then((r) => setList(r.data || []))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string } };
        setError(err?.body?.error || "Could not load jobs");
      })
      .finally(() => setLoading(false));
  }, [status]);

  const hasCounts = list.some((j) => typeof j.applicants_count === "number");

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Job posts
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Create and manage your openings.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.doc,.txt"
            className="hidden"
            onChange={onJdFile}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={importing}
            className="rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 px-4 py-2 text-sm font-semibold hover:bg-indigo-50 dark:hover:bg-indigo-950/30 disabled:opacity-50 transition"
          >
            {importing ? "Reading JD..." : "Import JD"}
          </button>
          <Link
            href="/ats/employer/jobs/new"
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
          >
            + New job
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value || "all"}
            onClick={() => setStatus(f.value)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              status === f.value
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-4xl">💼</div>
          <p className="mt-3 text-sm text-slate-500">
            No jobs {status ? `in "${status}"` : "yet"}.
          </p>
          <Link
            href="/ats/employer/jobs/new"
            className="mt-4 inline-block rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
          >
            Post your first job →
          </Link>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="text-left px-4 py-3">Title</th>
                  <th className="text-left px-4 py-3">Department</th>
                  <th className="text-left px-4 py-3">City</th>
                  <th className="text-left px-4 py-3">Type</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3">Openings</th>
                  {hasCounts && (
                    <th className="text-right px-4 py-3">Applicants</th>
                  )}
                  <th className="text-right px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                {list.map((j) => (
                  <tr
                    key={j.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/ats/employer/jobs/${j.id}`}
                        className="font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400"
                      >
                        {j.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {j.department?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {j.city?.name || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300 capitalize">
                      {(j.role_type || j.hiring_type || "—").replace(/_/g, " ")}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                          STATUS_BADGE[j.status] || "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {j.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">
                      {j.openings ?? "—"}
                    </td>
                    {hasCounts && (
                      <td className="px-4 py-3 text-right">
                        {typeof j.applicants_count === "number" ? (
                          <Link
                            href={`/ats/employer/applicants?job_id=${j.id}`}
                            className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            {j.applicants_count}
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/ats/employer/jobs/${j.id}`}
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
            {list.map((j) => (
              <Link
                key={j.id}
                href={`/ats/employer/jobs/${j.id}`}
                className="block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 hover:border-indigo-300 dark:hover:border-indigo-700"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {j.title}
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize shrink-0 ${
                      STATUS_BADGE[j.status] || "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {j.status}
                  </span>
                </div>
                <div className="mt-2 text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                  {j.department?.name && <span>{j.department.name}</span>}
                  {j.city?.name && <span>· {j.city.name}</span>}
                  {j.role_type && (
                    <span className="capitalize">
                      · {j.role_type.replace(/_/g, " ")}
                    </span>
                  )}
                  {j.openings ? <span>· {j.openings} openings</span> : null}
                </div>
                {typeof j.applicants_count === "number" && (
                  <div className="mt-2 text-xs text-indigo-600 dark:text-indigo-400 font-semibold">
                    {j.applicants_count} applicant
                    {j.applicants_count === 1 ? "" : "s"}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
