"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";

type Applicant = {
  id: string;
  status: string;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
  inserted_at?: string;
};

type Job = {
  id: string;
  title: string;
  status: string;
};

const COLUMNS: { value: string; label: string; bg: string }[] = [
  { value: "applied", label: "Applied", bg: "bg-slate-100 dark:bg-slate-800/60" },
  {
    value: "shortlisted",
    label: "Shortlisted",
    bg: "bg-blue-100 dark:bg-blue-900/30",
  },
  {
    value: "interview",
    label: "Interview",
    bg: "bg-amber-100 dark:bg-amber-900/30",
  },
  {
    value: "offered",
    label: "Offered",
    bg: "bg-purple-100 dark:bg-purple-900/30",
  },
  {
    value: "accepted",
    label: "Accepted",
    bg: "bg-emerald-100 dark:bg-emerald-900/30",
  },
  {
    value: "hired",
    label: "Hired",
    bg: "bg-emerald-100 dark:bg-emerald-900/30",
  },
  {
    value: "joined",
    label: "Joined",
    bg: "bg-emerald-600/90 text-white dark:bg-emerald-700",
  },
];

const STATUS_OPTIONS = [
  ...COLUMNS.map((c) => ({ value: c.value, label: c.label })),
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "no_show", label: "No-show" },
];

export default function PipelinePage() {
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobFilter, setJobFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ data: Applicant[] }>(`/ats/employer/applicants`);
      setApplicants(r.data || []);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string } };
      setError(err?.body?.error || "Could not load pipeline");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    api<{ data: Job[] }>(`/ats/employer/jobs`)
      .then((r) => setJobs(r.data || []))
      .catch(() => setJobs([]));
  }, []);

  const filtered = useMemo(() => {
    if (!jobFilter) return applicants;
    return applicants.filter((a) => a.job?.id === jobFilter);
  }, [applicants, jobFilter]);

  const byStatus = useMemo(() => {
    const m: Record<string, Applicant[]> = {};
    for (const col of COLUMNS) m[col.value] = [];
    for (const a of filtered) {
      if (m[a.status]) m[a.status].push(a);
    }
    return m;
  }, [filtered]);

  async function changeStatus(id: string, status: string) {
    setUpdating(id);
    // Optimistic: update locally, revert on failure
    const prev = applicants;
    setApplicants((list) =>
      list.map((a) => (a.id === id ? { ...a, status } : a))
    );
    try {
      await api(`/ats/employer/applicants/${id}/status`, {
        method: "PUT",
        body: { status },
      });
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Status update failed");
      setApplicants(prev);
    } finally {
      setUpdating(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Pipeline
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Move candidates between hiring stages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Job
          </label>
          <select
            value={jobFilter}
            onChange={(e) => setJobFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All jobs</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : (
        <div className="overflow-x-auto pb-3">
          <div className="flex gap-3 min-w-max">
            {COLUMNS.map((col) => {
              const items = byStatus[col.value] || [];
              return (
                <div
                  key={col.value}
                  className="w-72 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <div
                    className={`px-3 py-2 text-xs font-bold uppercase tracking-wider ${col.bg}`}
                  >
                    <div className="flex items-center justify-between">
                      <span>{col.label}</span>
                      <span className="rounded-full bg-white/70 dark:bg-slate-900/70 px-2 py-0.5 text-[10px] text-slate-700 dark:text-slate-200">
                        {items.length}
                      </span>
                    </div>
                  </div>
                  <div className="p-2 space-y-2 min-h-[8rem] max-h-[70vh] overflow-y-auto">
                    {items.length === 0 ? (
                      <div className="px-2 py-6 text-xs text-slate-400 text-center">
                        No candidates here yet
                      </div>
                    ) : (
                      items.map((a) => (
                        <PipelineCard
                          key={a.id}
                          applicant={a}
                          disabled={updating === a.id}
                          onChange={(s) => changeStatus(a.id, s)}
                        />
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function PipelineCard({
  applicant,
  onChange,
  disabled,
}: {
  applicant: Applicant;
  onChange: (s: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3">
      <Link
        href={`/ats/employer/applicants/${applicant.id}`}
        className="block font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400"
      >
        {applicant.candidate?.name || "—"}
      </Link>
      <div className="mt-0.5 text-xs text-slate-500">
        {applicant.job?.title || "—"}
      </div>
      {applicant.inserted_at && (
        <div className="mt-1 text-[10px] text-slate-400">
          Applied {new Date(applicant.inserted_at).toLocaleDateString()}
        </div>
      )}
      <select
        value={applicant.status}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="mt-2 w-full rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
