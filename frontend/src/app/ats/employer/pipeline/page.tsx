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

// Stages in the order Divya / HR works through them. "All" prepended
// so the default view is everything; closed states (rejected,
// withdrawn, no_show) collapse into a single "Closed" tab so the
// chip row stays scannable.
const STAGES: { value: string; label: string; pill: string }[] = [
  { value: "all", label: "All", pill: "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200" },
  { value: "applied", label: "Applied", pill: "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300" },
  { value: "shortlisted", label: "Shortlisted", pill: "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300" },
  { value: "interview", label: "Interview", pill: "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300" },
  { value: "offered", label: "Offered", pill: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300" },
  { value: "accepted", label: "Accepted", pill: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300" },
  { value: "hired", label: "Hired", pill: "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300" },
  { value: "joined", label: "Joined", pill: "bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200" },
  { value: "closed", label: "Closed", pill: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300" },
];

// Every selectable status (used by the per-row dropdown). Mirrors
// the @statuses list on Thn.Applications.Application; reordered
// here to match the visual flow on screen.
const STATUS_OPTIONS = [
  { value: "applied", label: "Applied" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "interview", label: "Interview" },
  { value: "offered", label: "Offered" },
  { value: "accepted", label: "Accepted" },
  { value: "hired", label: "Hired" },
  { value: "joined", label: "Joined" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "no_show", label: "No-show" },
];

const CLOSED_STATUSES = new Set(["rejected", "withdrawn", "no_show"]);

export default function PipelinePage() {
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobFilter, setJobFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [search, setSearch] = useState("");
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

  // Counts per stage chip — computed once from the job-filtered
  // applicant set so the chips reflect what the user is looking at,
  // not the full unfiltered pool.
  const jobScoped = useMemo(() => {
    if (!jobFilter) return applicants;
    return applicants.filter((a) => a.job?.id === jobFilter);
  }, [applicants, jobFilter]);

  const counts = useMemo(() => {
    const m: Record<string, number> = { all: jobScoped.length };
    for (const s of STAGES) {
      if (s.value === "all" || s.value === "closed") continue;
      m[s.value] = 0;
    }
    m.closed = 0;
    for (const a of jobScoped) {
      if (CLOSED_STATUSES.has(a.status)) m.closed = (m.closed || 0) + 1;
      else if (m[a.status] !== undefined) m[a.status]++;
    }
    return m;
  }, [jobScoped]);

  const visible = useMemo(() => {
    let rows = jobScoped;
    if (stageFilter !== "all") {
      if (stageFilter === "closed") {
        rows = rows.filter((a) => CLOSED_STATUSES.has(a.status));
      } else {
        rows = rows.filter((a) => a.status === stageFilter);
      }
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (a) =>
          (a.candidate?.name || "").toLowerCase().includes(q) ||
          (a.candidate?.phone || "").includes(q) ||
          (a.candidate?.email || "").toLowerCase().includes(q) ||
          (a.job?.title || "").toLowerCase().includes(q)
      );
    }
    // Newest applications first — Divya's day starts with whoever
    // applied overnight, not whoever applied 3 months ago.
    return [...rows].sort((a, b) =>
      (b.inserted_at || "").localeCompare(a.inserted_at || "")
    );
  }, [jobScoped, stageFilter, search]);

  async function changeStatus(id: string, status: string) {
    setUpdating(id);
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
      {/* Page header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Pipeline
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Move candidates between hiring stages. Click any row to open the
            full profile.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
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

      {/* Stage chip filter row */}
      <div className="flex flex-wrap gap-1.5">
        {STAGES.map((s) => {
          const active = stageFilter === s.value;
          const n = counts[s.value] ?? 0;
          return (
            <button
              key={s.value}
              onClick={() => setStageFilter(s.value)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition border ${
                active
                  ? "border-indigo-400 bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200"
                  : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700"
              }`}
            >
              <span>{s.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  active
                    ? "bg-indigo-200 dark:bg-indigo-900 text-indigo-900 dark:text-indigo-200"
                    : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                }`}
              >
                {n}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="flex items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, email, or job…"
          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        />
        {(search || jobFilter || stageFilter !== "all") && (
          <button
            onClick={() => {
              setSearch("");
              setJobFilter("");
              setStageFilter("all");
            }}
            className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 whitespace-nowrap"
          >
            Clear filters
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          Loading…
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          No candidates match these filters.
        </div>
      ) : (
        <>
          {/* Desktop / tablet: table layout. Cleaner visual hierarchy +
              scannable columns vs. the previous horizontal kanban
              that needed sideways scrolling to see all stages. */}
          <div className="hidden md:block overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Candidate</th>
                  <th className="px-4 py-2.5">Job</th>
                  <th className="px-4 py-2.5">Stage</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Applied</th>
                  <th className="px-4 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr
                    key={a.id}
                    className="border-t border-slate-200 dark:border-slate-700/60 hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/ats/employer/applicants/${a.id}`}
                        className="font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400"
                      >
                        {a.candidate?.name || (
                          <span className="italic text-slate-400">(no name)</span>
                        )}
                      </Link>
                      {a.candidate?.phone && (
                        <div className="text-xs text-slate-500 mt-0.5">
                          {a.candidate.phone}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {a.job?.title || (
                        <span className="italic text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StageCell
                        status={a.status}
                        disabled={updating === a.id}
                        onChange={(s) => changeStatus(a.id, s)}
                      />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                      {a.inserted_at
                        ? new Date(a.inserted_at).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/ats/employer/applicants/${a.id}`}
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

          {/* Mobile: card layout. Same data, vertical, no horizontal
              scroll. Drop down to change stage like the desktop row. */}
          <div className="md:hidden space-y-2">
            {visible.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      href={`/ats/employer/applicants/${a.id}`}
                      className="font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      {a.candidate?.name || "(no name)"}
                    </Link>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {a.job?.title || "—"}
                    </div>
                  </div>
                  <StagePill status={a.status} />
                </div>
                {a.candidate?.phone && (
                  <div className="text-xs text-slate-500">{a.candidate.phone}</div>
                )}
                <div className="flex items-center gap-2">
                  <select
                    value={a.status}
                    onChange={(e) => changeStatus(a.id, e.target.value)}
                    disabled={updating === a.id}
                    className="flex-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                  >
                    {STATUS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-[10px] text-slate-500 whitespace-nowrap">
                    {a.inserted_at
                      ? new Date(a.inserted_at).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                        })
                      : ""}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Stage column on the desktop table — pill + select side-by-side so
// the user can both SEE the current status at a glance AND change it
// without a click+open dropdown chain.
function StageCell({
  status,
  onChange,
  disabled,
}: {
  status: string;
  onChange: (s: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <StagePill status={status} />
      <select
        value={status}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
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

function StagePill({ status }: { status: string }) {
  const palette: Record<string, string> = {
    applied: "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300",
    shortlisted: "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300",
    interview: "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300",
    offered: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300",
    accepted: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300",
    hired: "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    joined: "bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200",
    rejected: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    withdrawn: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400",
    no_show: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
  };
  return (
    <span
      className={`inline-flex w-fit rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${
        palette[status] || palette.applied
      }`}
    >
      {status}
    </span>
  );
}
