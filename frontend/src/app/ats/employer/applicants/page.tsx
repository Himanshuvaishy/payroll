"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong } from "@/lib/dates";
import { WhatsAppPhone } from "@/components/wa-phone";

type Applicant = {
  id: string;
  status: string;
  cover_letter?: string;
  notes?: string;
  joined_at?: string | null;
  payroll_employee_code?: string | null;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
  inserted_at?: string;
  // Set by backend when this candidate has another no-show
  // application at this company. Surfaced as a ⚠ chip next to the
  // name so HR sees the history without clicking into the profile.
  // Divya 2026-06-10.
  has_prior_no_show?: boolean;
};

type Job = {
  id: string;
  title: string;
};

// Pipeline statuses — manager-requested rename 2026-06-09. Kitchen
// hiring flow uses literal cooking trial sessions ("Trial Scheduled"
// instead of generic "Interview") and tracks two trial-specific
// failure modes ("No Show for Trial" / "Rejected Post Trial") plus
// an "Onhold" parking lane for paused candidates.
const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "applied", label: "Applied" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "trial_scheduled", label: "Trial Scheduled" },
  { value: "offered", label: "Offered" },
  { value: "accepted", label: "Accepted" },
  { value: "hired", label: "Hired" },
  { value: "joined", label: "Joined ✓" },
  { value: "rejected", label: "Rejected" },
  { value: "no_show_for_trial", label: "No Show for Trial" },
  { value: "rejected_post_trial", label: "Rejected Post Trial" },
  { value: "on_hold", label: "Onhold" },
];

const STATUS_BADGE: Record<string, string> = {
  applied: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  shortlisted: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  trial_scheduled: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  // Legacy alias — old rows that still have status="interview" render
  // with the same amber styling as the new trial_scheduled label.
  interview: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  offered: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  hired: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  joined: "bg-emerald-600 text-white",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  no_show_for_trial: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  rejected_post_trial: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  on_hold: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300",
  withdrawn: "bg-slate-100 text-slate-500",
  no_show: "bg-rose-100 text-rose-700",
};

// Pretty labels for each status — used when rendering the pill text
// since raw enum values like "trial_scheduled" or "no_show_for_trial"
// look ugly in the UI. Keep the keys in sync with @statuses in the
// backend Application schema.
export const STATUS_LABEL: Record<string, string> = {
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

export default function ApplicantsPage() {
  return (
    <Suspense fallback={<div className="text-sm text-slate-500">Loading…</div>}>
      <ApplicantsPageInner />
    </Suspense>
  );
}

function ApplicantsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlStatus = searchParams.get("status") || "";
  const urlJobId = searchParams.get("job_id") || "";

  const [list, setList] = useState<Applicant[]>([]);
  const [jobTitle, setJobTitle] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Build a new querystring that preserves the OTHER param when one is
  // toggled. Used by the status chips + the "× clear job" affordance.
  const buildQs = useCallback(
    (next: { status?: string; job_id?: string }): string => {
      const params = new URLSearchParams();
      const s = next.status !== undefined ? next.status : urlStatus;
      const j = next.job_id !== undefined ? next.job_id : urlJobId;
      if (s) params.set("status", s);
      if (j) params.set("job_id", j);
      const qs = params.toString();
      return qs ? `?${qs}` : "";
    },
    [urlStatus, urlJobId]
  );

  // Whenever job_id changes, resolve its title for the chip. (Optional —
  // if the call fails we just show the ID.) Cached in a tiny in-memory
  // map so flicking through chips doesn't re-fetch.
  useEffect(() => {
    if (!urlJobId) {
      setJobTitle(null);
      return;
    }
    api<{ data: Job }>(`/ats/employer/jobs/${urlJobId}`)
      .then((r) => setJobTitle(r.data?.title || null))
      .catch(() => setJobTitle(null));
  }, [urlJobId]);

  // Load applicants — server filters by status AND job_id when both
  // are present (controller passes both into Applications.list_for_company).
  useEffect(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (urlStatus) params.set("status", urlStatus);
    if (urlJobId) params.set("job_id", urlJobId);
    const q = params.toString();
    api<{ data: Applicant[] }>(
      `/ats/employer/applicants${q ? `?${q}` : ""}`
    )
      .then((r) => setList(r.data || []))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string } };
        setError(err?.body?.error || "Could not load applicants");
      })
      .finally(() => setLoading(false));
  }, [urlStatus, urlJobId]);

  const visible = useMemo(() => list, [list]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Applicants
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            All candidates across your job posts.
          </p>
        </div>
        <Link
          href="/ats/employer/import"
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
        >
          + Add candidate
        </Link>
      </div>

      {urlJobId && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-2 rounded-full bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 px-3 py-1 text-xs font-medium">
            Filtered by job:{" "}
            <strong className="font-semibold">
              {jobTitle || urlJobId}
            </strong>
            <button
              type="button"
              onClick={() => router.push(`/ats/employer/applicants${buildQs({ job_id: "" })}`)}
              className="ml-1 rounded-full hover:bg-indigo-200 dark:hover:bg-indigo-800/40 w-5 h-5 inline-flex items-center justify-center text-indigo-600 dark:text-indigo-300"
              aria-label="Clear job filter"
            >
              ×
            </button>
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value || "all"}
            onClick={() =>
              router.push(`/ats/employer/applicants${buildQs({ status: f.value })}`)
            }
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              urlStatus === f.value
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
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-4xl">👤</div>
          <p className="mt-3 text-sm text-slate-500">
            No applicants {urlStatus ? `in "${urlStatus}"` : "yet"}
            {urlJobId ? ` for this job` : ""}.
          </p>
        </div>
      ) : (
        <>
        {/* Desktop ≥md: table. Mobile gets the card list below — same
            data, vertical stack, no horizontal scroll on phones. */}
        <div className="hidden md:block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Candidate</th>
                <th className="text-left px-4 py-3">Job</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3 hidden sm:table-cell">Applied</th>
                <th className="text-right px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {visible.map((a) => (
                // Entire row clickable — navigates to applicant detail.
                // Same UX pattern as Talent pool (Om 2026-06-09 — clicking
                // anywhere on the row should open the profile). The
                // WhatsApp phone chip and the Open link inside the row
                // both stopPropagation / share the same target so HR
                // never accidentally lands on the wrong place.
                <tr
                  key={a.id}
                  onClick={() => router.push(`/ats/employer/applicants/${a.id}`)}
                  className="group cursor-pointer transition hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                        {a.candidate?.name || "—"}
                      </span>
                      {a.has_prior_no_show && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap"
                          title="This candidate previously no-showed for a trial on a different application. Review the history before scheduling another trial."
                        >
                          ⚠ Prior no-show
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5">
                      <WhatsAppPhone phone={a.candidate?.phone} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    {a.job?.title || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[a.status] || "bg-slate-100 text-slate-700"}`}>
                      {a.status === "joined"
                        ? `✓ Joined · ${a.payroll_employee_code || ""}`
                        : (STATUS_LABEL[a.status] || a.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 hidden sm:table-cell">
                    {formatDateLong(a.inserted_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/ats/employer/applicants/${a.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline opacity-70 group-hover:opacity-100 transition"
                    >
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile <md: card list */}
        <ul className="md:hidden space-y-3">
          {visible.map((a) => (
            <li
              key={a.id}
              onClick={() => router.push(`/ats/employer/applicants/${a.id}`)}
              className="cursor-pointer rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 transition hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {a.candidate?.name || "—"}
                    </span>
                    {a.has_prior_no_show && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                        ⚠ Prior no-show
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    {a.job?.title || "—"}
                  </div>
                  <div className="mt-1" onClick={(e) => e.stopPropagation()}>
                    <WhatsAppPhone phone={a.candidate?.phone} />
                  </div>
                </div>
                <Link
                  href={`/ats/employer/applicants/${a.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Open →
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[a.status] || "bg-slate-100 text-slate-700"}`}>
                  {a.status === "joined"
                    ? `✓ Joined · ${a.payroll_employee_code || ""}`
                    : (STATUS_LABEL[a.status] || a.status)}
                </span>
                <span className="text-[11px] text-slate-500">
                  {formatDateLong(a.inserted_at)}
                </span>
              </div>
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
