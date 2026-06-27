"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { WhatsAppPhone } from "@/components/wa-phone";
import { whatsAppMessageForStage } from "@/lib/ats-whatsapp-templates";

type Applicant = {
  id: string;
  status: string;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
  inserted_at?: string;
  // Free-form notes blob shared with the applicant detail page.
  // Surfaced as a tooltip on hover (via title attr) + edited via the
  // NotesModal that opens when admin clicks the candidate name.
  notes?: string | null;
  // True when this candidate has at least one OTHER no-show
  // application at this company. Surfaced as an inline ⚠ chip on
  // the Pipeline row so HR sees the history without clicking the
  // profile. Divya 2026-06-10 — wanted the warning visible at the
  // list level, not just on the applicant detail page.
  has_prior_no_show?: boolean;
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
// 2026-06-09 — manager-requested pipeline rename. Stages renamed:
//   interview → trial_scheduled (kitchen-specific)
// New buckets added: no_show_for_trial, rejected_post_trial, on_hold.
// The "Closed" tab folds in the three rejection-flavoured states so
// the chip row stays scannable; "Onhold" gets its own tab because
// these candidates often come back to active flow.
const STAGES: { value: string; label: string; pill: string }[] = [
  { value: "all", label: "All", pill: "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200" },
  { value: "applied", label: "Applied", pill: "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300" },
  { value: "contacted", label: "Contacted", pill: "bg-cyan-100 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300" },
  { value: "shortlisted", label: "Shortlisted", pill: "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300" },
  { value: "trial_scheduled", label: "Trial / Interview Scheduled", pill: "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300" },
  { value: "offered", label: "Offered", pill: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300" },
  { value: "accepted", label: "Accepted", pill: "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300" },
  { value: "hired", label: "Hired", pill: "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300" },
  { value: "joined", label: "Joined", pill: "bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200" },
  { value: "on_hold", label: "Onhold", pill: "bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300" },
  // Negative terminal states surfaced as their own chips (Himanshu
  // 2026-06-18 — replaced the old "Blacklisted" rollup so HR can see
  // each bucket). Legacy "interview"→trial, "no_show"→no_show_for_trial
  // fold in via STATUS_ALIAS. "withdrawn" has no chip (rare) but shows
  // under All + the row dropdown.
  { value: "rejected", label: "Rejected", pill: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300" },
  { value: "no_show_for_trial", label: "No Show for Trial / Interview", pill: "bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-300" },
  { value: "rejected_post_trial", label: "Rejected Post Trial / Interview", pill: "bg-rose-200 dark:bg-rose-900 text-rose-800 dark:text-rose-200" },
];

// Every selectable status (used by the per-row dropdown). Mirrors
// the @statuses list on Thn.Applications.Application; reordered
// here to match the visual flow on screen.
const STATUS_OPTIONS = [
  { value: "applied", label: "Applied" },
  { value: "contacted", label: "Contacted" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "trial_scheduled", label: "Trial / Interview Scheduled" },
  { value: "offered", label: "Offered" },
  { value: "accepted", label: "Accepted" },
  { value: "hired", label: "Hired" },
  { value: "joined", label: "Joined" },
  { value: "rejected", label: "Rejected" },
  { value: "no_show_for_trial", label: "No Show for Trial / Interview" },
  { value: "rejected_post_trial", label: "Rejected Post Trial / Interview" },
  { value: "on_hold", label: "Onhold" },
  { value: "withdrawn", label: "Withdrawn" },
];

// Stage priority for the Pipeline list sort — Divya 2026-06-10:
// "Sort by applied first | trail | on hold | no show". Applied,
// Shortlisted, Trial Scheduled sit at the top because they're the
// active-action rows HR works on day-to-day. Hired/Joined sink to
// mid because those are already done. Onhold + no-shows sit lower
// because they need a decision but aren't blocking new hires.
// Blacklisted statuses (Rejected / Withdrawn) go last — HR rarely
// re-engages with these. Lower number = higher in the list.
const STAGE_PRIORITY: Record<string, number> = {
  applied: 0,
  contacted: 1,
  shortlisted: 2,
  trial_scheduled: 3,
  interview: 3,
  offered: 4,
  accepted: 5,
  hired: 6,
  joined: 7,
  on_hold: 8,
  no_show_for_trial: 9,
  no_show: 10,
  rejected_post_trial: 11,
  rejected: 12,
  withdrawn: 13,
};

// Legacy status aliases → their current chip. Old DB rows with
// "interview" fold into Trial / Interview Scheduled; "no_show" into
// No Show for Trial / Interview. Used by the chip counts + filter so
// renamed values aren't orphaned.
const STATUS_ALIAS: Record<string, string> = {
  interview: "trial_scheduled",
  no_show: "no_show_for_trial",
};

export default function PipelinePage() {
  // useSearchParams must be used inside a Suspense boundary in
  // Next.js App Router. Wrap the page in a Suspense fallback so
  // landing on /pipeline?stage=trial_scheduled from the dashboard
  // (Divya 2026-06-10) hydrates with the correct filter pre-applied.
  return (
    <Suspense fallback={<div className="text-sm text-slate-500">Loading…</div>}>
      <PipelineInner />
    </Suspense>
  );
}

function PipelineInner() {
  const searchParams = useSearchParams();
  // Honour ?stage= when present so the dashboard chip links land in
  // the filtered view. Defaults to "all" otherwise. We don't keep the
  // URL in sync on subsequent chip clicks — the local state is enough.
  const initialStage = searchParams?.get("stage") || "all";

  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobFilter, setJobFilter] = useState("");
  const [stageFilter, setStageFilter] = useState(initialStage);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  // When set, the NotesModal is open editing this row's notes. Clicking
  // the candidate name in the table opens the modal. Per Divya
  // 2026-06-09 — "by clicking on names, notes should open."
  const [notesTarget, setNotesTarget] = useState<Applicant | null>(null);
  // When set, the payroll-onboard modal is open for this candidate.
  // Opened by picking "Joined" in the stage dropdown (see changeStatus).
  const [onboardTarget, setOnboardTarget] = useState<Applicant | null>(null);
  // Multi-select for bulk WhatsApp. Holds application ids; only rows
  // with a real phone are selectable. Himanshu 2026-06-12.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  // WhatsApp message templates keyed by ATS stage. Fetched once on
  // mount from the WhatsApp Templates store (/ats/employer/wa-templates)
  // — the page HR manages. whatsAppMessageForStage prefers the matching
  // stage template over the hardcoded English defaults; an empty map
  // (brand-new company) falls back to the defaults. Himanshu 2026-06-18:
  // "the WhatsApp message for the chosen status should use the template
  // from WhatsApp Templates."
  const [hrTemplates, setHrTemplates] = useState<Record<string, string>>({});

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
    // Fetch the company's WhatsApp Templates (one per stage) and map
    // them to {stage_key => body} for whatsAppMessageForStage. The
    // store's keys are the pipeline stage codes, so a candidate at
    // status X picks template X. Quiet failure → baked-in defaults.
    api<{ data: { key: string; body: string }[] }>(`/ats/employer/wa-templates`)
      .then((r) =>
        setHrTemplates(
          Object.fromEntries((r.data || []).map((t) => [t.key, t.body])),
        ),
      )
      .catch(() => setHrTemplates({}));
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
      if (s.value === "all") continue;
      m[s.value] = 0;
    }
    for (const a of jobScoped) {
      const k = STATUS_ALIAS[a.status] || a.status;
      if (m[k] !== undefined) m[k]++;
    }
    return m;
  }, [jobScoped]);

  const visible = useMemo(() => {
    let rows = jobScoped;
    if (stageFilter !== "all") {
      // Match exact status OR a legacy alias that maps to this chip
      // (interview→trial_scheduled, no_show→no_show_for_trial).
      rows = rows.filter((a) => (STATUS_ALIAS[a.status] || a.status) === stageFilter);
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
    // Stage priority first (Applied → Trial Scheduled → Onhold →
    // No Show), newest applied second as tie-break. Divya 2026-06-10
    // — wants the most-actionable rows at the top so HR's morning
    // scan starts with the people who actually need a decision.
    // Within each stage tier, newest inserted_at wins.
    return [...rows].sort((a, b) => {
      const pa = STAGE_PRIORITY[a.status] ?? 99;
      const pb = STAGE_PRIORITY[b.status] ?? 99;
      if (pa !== pb) return pa - pb;
      return (b.inserted_at || "").localeCompare(a.inserted_at || "");
    });
  }, [jobScoped, stageFilter, search]);

  async function changeStatus(id: string, status: string) {
    // "Joined" is special: don't silently flip the status — moving a
    // candidate to Joined must run payroll onboarding (collect team /
    // shift / designation / joining date / salary → create the employee).
    // Open the modal; the onboard call sets status=joined itself once the
    // employee is created. Applies to both the desktop + mobile dropdowns.
    if (status === "joined") {
      const a = applicants.find((x) => x.id === id);
      if (a) setOnboardTarget(a);
      return;
    }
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

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Only rows with a phone can receive WhatsApp — select-all skips
  // the phoneless ones rather than selecting rows we can't message.
  const selectableVisible = visible.filter((a) => a.candidate?.phone);
  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((a) => selected.has(a.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        selectableVisible.forEach((a) => next.delete(a.id));
        return next;
      }
      return new Set([...prev, ...selectableVisible.map((a) => a.id)]);
    });
  }

  const selectedApplicants = applicants.filter((a) => selected.has(a.id));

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
        {/* Job filter relocated into the search row below — per Om
            2026-06-09 it needs to be bigger + sit next to the search
            so the two primary filters are visible together. */}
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

      {/* Search + Job filter on one row. Both made larger (py-3,
          taller select) so they read as primary filters. The Job
          dropdown sits on the right and takes ~40% of the width on
          desktop, full width on mobile. Per Om 2026-06-09. */}
      <div className="flex flex-col sm:flex-row items-stretch gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="🔍 Search by name, phone, email, or job…"
          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        />
        <select
          value={jobFilter}
          onChange={(e) => setJobFilter(e.target.value)}
          className="sm:w-72 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none font-medium"
        >
          <option value="">All jobs</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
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
          <div className="hidden md:block rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
            {/* Note: no overflow-hidden here — would clip the hover
                notes popover that escapes to the right of the candidate
                name. Table's first/last rows handle their own corner
                rounding via the thead bg blending with the wrapper. */}
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800 text-left text-xs uppercase tracking-wider text-slate-500 [&_th:first-child]:rounded-tl-xl [&_th:last-child]:rounded-tr-xl">
                <tr>
                  <th className="pl-4 pr-1 py-2.5 w-8">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAll}
                      title="Select all (rows with a phone number)"
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-2.5">Candidate</th>
                  <th className="px-4 py-2.5">Job</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Phone</th>
                  <th className="px-4 py-2.5">Stage</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Applied</th>
                  <th className="px-4 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr
                    key={a.id}
                    className={`border-t border-slate-200 dark:border-slate-700/60 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition group ${
                      selected.has(a.id) ? "bg-indigo-50/60 dark:bg-indigo-950/30" : ""
                    }`}
                  >
                    <td className="pl-4 pr-1 py-2">
                      <input
                        type="checkbox"
                        checked={selected.has(a.id)}
                        disabled={!a.candidate?.phone}
                        onChange={() => toggleSelect(a.id)}
                        title={
                          a.candidate?.phone
                            ? "Select for bulk WhatsApp"
                            : "No phone number on this profile"
                        }
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-3">
                        <CandidateAvatar name={a.candidate?.name} />
                        <div className="min-w-0">
                          {/* Name with rich hover tooltip showing the
                              full notes content. Click opens the
                              Notes modal. Per Divya 2026-06-09 —
                              "on hovering name we see notes in a
                              popup". The CSS group/peer pattern
                              shows the styled card on hover. */}
                          <NameWithNotesHover
                            name={a.candidate?.name}
                            notes={a.notes}
                            onClick={() => setNotesTarget(a)}
                          />
                          {a.has_prior_no_show && <PriorNoShowChip />}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <span className="inline-flex rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {a.job?.title || "—"}
                      </span>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {/* Click-to-WhatsApp with stage-aware template
                          pre-filled in the message body. Trial Scheduled
                          → "your trial is confirmed, reach by [TIME]";
                          Offered → "we'd like to offer you the role";
                          etc. HR doesn't have to retype the boilerplate
                          for each candidate. Himanshu/Divya 2026-06-09.
                          Templates live in lib/ats-whatsapp-templates.
                          Square-bracket placeholders ([TIME], [LOCATION])
                          are intentional — HR fills them before sending. */}
                      {a.candidate?.phone ? (
                        <WhatsAppPhone
                          phone={a.candidate.phone}
                          message={whatsAppMessageForStage(a.status, a, hrTemplates)}
                        />
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <StageCell
                        status={a.status}
                        disabled={updating === a.id}
                        onChange={(s) => changeStatus(a.id, s)}
                      />
                    </td>
                    <td className="px-4 py-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {a.inserted_at
                        ? new Date(a.inserted_at).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })
                        : "—"}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <Link
                        href={`/ats/employer/applicants/${a.id}`}
                        className="inline-flex items-center whitespace-nowrap rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-xs font-semibold transition opacity-70 group-hover:opacity-100"
                      >
                        Open&nbsp;→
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
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex items-start gap-2">
                    {a.candidate?.phone && (
                      <input
                        type="checkbox"
                        checked={selected.has(a.id)}
                        onChange={() => toggleSelect(a.id)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 text-indigo-600"
                      />
                    )}
                    <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Link
                        href={`/ats/employer/applicants/${a.id}`}
                        className="font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400"
                      >
                        {a.candidate?.name || "(no name)"}
                      </Link>
                      {a.has_prior_no_show && <PriorNoShowChip />}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {a.job?.title || "—"}
                    </div>
                    </div>
                  </div>
                  <StagePill status={a.status} />
                </div>
                {/* Mobile card — same stage-aware template as the
                    desktop row so a tap from the mobile pipeline
                    also pre-fills the WhatsApp message. */}
                {a.candidate?.phone && (
                  <div className="text-xs">
                    <WhatsAppPhone
                      phone={a.candidate.phone}
                      message={whatsAppMessageForStage(a.status, a, hrTemplates)}
                    />
                  </div>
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
                {!["rejected", "rejected_post_trial", "withdrawn", "no_show_for_trial"].includes(a.status) && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => changeStatus(a.id, "rejected")}
                      disabled={updating === a.id}
                      className="flex-1 rounded-md border border-rose-300 dark:border-rose-700 px-2 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => changeStatus(a.id, "withdrawn")}
                      disabled={updating === a.id}
                      className="flex-1 rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      Withdraw
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Floating bulk-action bar — appears when rows are selected.
          Fixed to the bottom so it stays reachable however long the
          table is. */}
      {selected.size > 0 && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-2 shadow-xl">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
            {selected.size} selected
          </span>
          <button
            onClick={() => setBulkOpen(true)}
            className="rounded-full bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white transition whitespace-nowrap"
          >
            💬 Send WhatsApp
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          >
            Clear
          </button>
        </div>
      )}

      {bulkOpen && selectedApplicants.length > 0 && (
        <BulkWhatsAppModal
          applicants={selectedApplicants}
          hrTemplates={hrTemplates}
          onClose={() => setBulkOpen(false)}
          onSent={() => {
            setBulkOpen(false);
            setSelected(new Set());
          }}
        />
      )}

      {notesTarget && (
        <NotesModal
          applicant={notesTarget}
          onClose={() => setNotesTarget(null)}
          onSaved={(updatedNotes) => {
            // Optimistic local update so the 📝 icon + tooltip
            // reflect the new notes immediately, no full reload.
            setApplicants((prev) =>
              prev.map((row) =>
                row.id === notesTarget.id ? { ...row, notes: updatedNotes } : row
              )
            );
            setNotesTarget(null);
          }}
        />
      )}

      {onboardTarget && (
        <OnboardModal
          applicant={onboardTarget}
          onClose={() => setOnboardTarget(null)}
          onSuccess={() => {
            setOnboardTarget(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────
// OnboardModal — payroll enrollment dialog. Opens when a candidate is
// moved to "Joined" in the pipeline (see changeStatus). Collects everything
// payroll needs (team / shift / designation / joining date / salary), then
// POSTs to the onboard bridge which creates the employee, links the
// application, and SMSes the new hire an OTP login link. Nothing is auto-
// detected — the admin chooses team + shift explicitly.
function OnboardModal({
  applicant,
  onClose,
  onSuccess,
}: {
  applicant: Applicant;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [team, setTeam] = useState("");
  const [shift, setShift] = useState("");
  const [designation, setDesignation] = useState(applicant.job?.title || "");
  const [doj, setDoj] = useState(() => new Date().toISOString().slice(0, 10));
  const [salary, setSalary] = useState("");
  const [empCode, setEmpCode] = useState("…");
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: { employee_code: string } }>(
      "/ats/employer/applicants/preview-employee-code"
    )
      .then((r) => setEmpCode(r.data.employee_code))
      .catch(() => setEmpCode("TSH-???"));
    api<{ data: { id: number; name: string }[] }>("/departments")
      .then((r) => setTeams(r.data || []))
      .catch(() => setTeams([]));
  }, []);

  const canSubmit =
    team.trim() !== "" &&
    shift.trim() !== "" &&
    designation.trim() !== "" &&
    doj.trim() !== "" &&
    !submitting;

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setErr(null);
    try {
      await api(`/ats/employer/applicants/${applicant.id}/onboard`, {
        method: "POST",
        body: {
          team,
          shift,
          position: designation,
          date_of_joining: doj,
          salary: salary || null,
          employee_code: empCode,
          send_welcome_sms: true,
          company_id: 1,
        },
      });
      onSuccess();
    } catch (e: unknown) {
      const error = e as {
        body?: { error?: string; hint?: string };
        message?: string;
      };
      setErr(
        error?.body?.hint ||
          error?.body?.error ||
          error?.message ||
          "Onboard failed — please try again"
      );
      setSubmitting(false);
    }
  }

  const labelCls =
    "block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1";
  const inputCls =
    "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 focus:border-indigo-500 focus:outline-none";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Onboard {applicant.candidate?.name?.split(" ")[0] || "candidate"} to
            payroll
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Fill in the details to enroll this candidate as an employee. A
            WhatsApp/SMS login link is sent automatically.
          </p>
        </div>

        <div className="px-5 py-4 space-y-3">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <span className="text-xs text-slate-500">Name</span>
              <div className="font-medium text-slate-800 dark:text-slate-100">
                {applicant.candidate?.name || "—"}
              </div>
            </div>
            <div>
              <span className="text-xs text-slate-500">Phone</span>
              <div className="font-medium text-slate-800 dark:text-slate-100">
                {applicant.candidate?.phone || "—"}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Employee code</label>
              <input
                value={empCode}
                readOnly
                className={`${inputCls} bg-slate-50 dark:bg-slate-800/60`}
              />
            </div>
            <div>
              <label className={labelCls}>Joining date *</label>
              <input
                type="date"
                value={doj}
                onChange={(e) => setDoj(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Team *</label>
              <select
                value={team}
                onChange={(e) => setTeam(e.target.value)}
                className={inputCls}
              >
                <option value="">Select team…</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Shift / timing *</label>
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value)}
                className={inputCls}
              >
                <option value="">Select shift…</option>
                <option value="morning">Morning</option>
                <option value="evening">Evening</option>
                <option value="tech">Tech (9–6)</option>
                <option value="ops">Ops (9–6)</option>
              </select>
            </div>
          </div>

          <div>
            <label className={labelCls}>Designation *</label>
            <input
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="e.g. Commis Chef"
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Salary (₹ / month)</label>
            <input
              type="number"
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
              placeholder="optional — add now or later"
              className={inputCls}
            />
          </div>

          {err && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-300">
              {err}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={!canSubmit}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? "Onboarding…" : "Onboard to Payroll →"}
          </button>
        </div>
      </div>
    </div>
  );
}

// WhatsApp link builder for the bulk opener. Uses web.whatsapp.com/send
// (not wa.me) so on a DESKTOP each chat opens straight inside the
// recruiter's logged-in WhatsApp Web — message pre-typed, ready to send —
// instead of wa.me's extra "open WhatsApp?" chooser page. The message is
// sent from HR/owner's OWN WhatsApp number; they still tap Send in each
// chat (WhatsApp blocks programmatic send from a personal number).
function waLink(phone: string | null | undefined, message: string): string {
  const digits = (phone || "").replace(/\D/g, "");
  const text = message.trim();
  const base = `https://web.whatsapp.com/send?phone=${digits}`;
  return text ? `${base}&text=${encodeURIComponent(text)}` : base;
}

// Open a URL in a new tab via a synthetic anchor click rather than
// window.open(). Chrome/Edge block repeated window.open() calls from a
// single click (pop-up blocker) so a loop only opened the FIRST chat;
// programmatic <a target=_blank> clicks are treated as user-initiated
// navigations and Chrome reliably opens all of them from one gesture.
// Himanshu 2026-06-15 — "open all candidates in one go".
function openTab(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// Bulk WhatsApp modal. Two message modes:
//   • stage — each candidate gets their own stage-aware template (same
//     text the per-row chip pre-fills).
//   • custom — one message for everyone, with [NAME]/[JOB] substituted.
//
// IMPORTANT: this does NOT use the Twilio backend (that delivered as SMS
// when the WhatsApp Business channel couldn't reach a non-opted-in
// number). Instead it opens WhatsApp Web / app per candidate via wa.me —
// real WhatsApp from the recruiter's own number. True one-click bulk
// send isn't possible from a personal WhatsApp number (needs the paid
// Business API), so we walk through the selected candidates one chat at
// a time: each "Open" is a direct click → no popup blocking. The user
// hits Send inside WhatsApp, comes back, opens the next. Himanshu
// 2026-06-13 — "make it go to WhatsApp, not SMS".
function BulkWhatsAppModal({
  applicants,
  hrTemplates,
  onClose,
  onSent,
}: {
  applicants: Applicant[];
  hrTemplates: Record<string, string>;
  onClose: () => void;
  onSent: () => void;
}) {
  const [mode, setMode] = useState<"stage" | "custom">("stage");
  const [custom, setCustom] = useState(
    "Hi [NAME], this is regarding your application for [JOB]. "
  );
  // Indices already opened in WhatsApp, so the list shows progress and
  // we can auto-advance to the next unopened candidate.
  const [opened, setOpened] = useState<Set<number>>(new Set());

  function messageFor(a: Applicant): string {
    if (mode === "stage") {
      return whatsAppMessageForStage(a.status, a, hrTemplates);
    }
    return custom
      .replaceAll("[NAME]", a.candidate?.name || "there")
      .replaceAll("[JOB]", a.job?.title || "the role");
  }

  function openOne(i: number) {
    const a = applicants[i];
    if (!a?.candidate?.phone) return;
    openTab(waLink(a.candidate.phone, messageFor(a)));
    setOpened((prev) => new Set(prev).add(i));
  }

  // NOTE: no "open all at once" — WhatsApp Web allows only ONE active
  // session per browser, so blasting many web.whatsapp.com tabs makes
  // them fight ("WhatsApp is open in another window"). The correct flow
  // is one chat at a time: open → tap Send in WhatsApp → Next. Himanshu
  // 2026-06-15 (chose manual flow over the broken multi-tab approach).

  // Next candidate not yet opened — drives the big primary button.
  const nextIdx = applicants.findIndex((_, i) => !opened.has(i));
  const allDone = nextIdx === -1;
  const previewMsg = applicants.length > 0 ? messageFor(applicants[0]) : "";
  const hasBlanks = applicants.some((a) => /\[[A-Z_ ]+\]/.test(messageFor(a)));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            💬 WhatsApp {applicants.length} candidate
            {applicants.length === 1 ? "" : "s"}
          </h2>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Message mode + composer */}
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              onClick={() => setMode("stage")}
              className={`rounded-full px-3 py-1.5 font-medium transition ${
                mode === "stage"
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              Stage template (per candidate)
            </button>
            <button
              onClick={() => setMode("custom")}
              className={`rounded-full px-3 py-1.5 font-medium transition ${
                mode === "custom"
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              Custom message
            </button>
          </div>

          {mode === "custom" && (
            <div>
              <textarea
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                rows={4}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                [NAME] and [JOB] are replaced per candidate.
              </p>
            </div>
          )}

          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-1">
              Preview — {applicants[0]?.candidate?.name || "first candidate"}
              {applicants.length > 1 ? ` (+${applicants.length - 1} more)` : ""}
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-32 overflow-y-auto">
              {previewMsg || "(empty message)"}
            </div>
          </div>

          {hasBlanks && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              ⚠ Some messages still contain [PLACEHOLDERS] (e.g. [TIME],
              [LOCATION]). Edit them in the WhatsApp chat before hitting send,
              or use a custom message.
            </div>
          )}

          {/* How it works — one chat at a time (WhatsApp Web = single
              session, so opening many tabs at once doesn't work). */}
          <p className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
            Click <span className="font-medium">Open WhatsApp</span> below (or the big
            button) to open a candidate&apos;s chat with the message pre-typed → hit
            {" "}<span className="font-medium">Send</span> in WhatsApp → come back and
            open the next. WhatsApp Web only runs one chat at a time, and it doesn&apos;t
            allow auto-send from a personal number, so messages go one at a time.
          </p>

          {/* Candidate checklist */}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 max-h-56 overflow-y-auto">
            {applicants.map((a, i) => {
              const done = opened.has(i);
              const isNext = i === nextIdx;
              const noPhone = !a.candidate?.phone;
              return (
                <li
                  key={a.id}
                  className={`flex items-center justify-between gap-3 px-3 py-2 ${
                    isNext ? "bg-emerald-50/60 dark:bg-emerald-950/20" : ""
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-sm">
                      {done ? "✅" : noPhone ? "🚫" : "⬜"}
                    </span>
                    <span className="truncate text-sm text-slate-800 dark:text-slate-200">
                      {a.candidate?.name || "(no name)"}
                    </span>
                  </div>
                  <button
                    disabled={noPhone}
                    onClick={() => openOne(i)}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      noPhone
                        ? "bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed"
                        : done
                          ? "border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                          : "bg-emerald-600 hover:bg-emerald-500 text-white"
                    }`}
                  >
                    {noPhone ? "No phone" : done ? "Re-open" : "Open WhatsApp"}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {opened.size} of {applicants.length} opened
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={onClose}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Close
              </button>
              {allDone ? (
                <button
                  onClick={onSent}
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-sm font-semibold text-white"
                >
                  Done
                </button>
              ) : (
                <button
                  onClick={() => openOne(nextIdx)}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white"
                >
                  {opened.size === 0
                    ? `Open WhatsApp — ${applicants[nextIdx]?.candidate?.name || "next"}`
                    : `Next → ${applicants[nextIdx]?.candidate?.name || ""}`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Stage column on the desktop table — pill + select side-by-side so
// the user can both SEE the current status at a glance AND change it
// without a click+open dropdown chain.
// Stage cell — polished version. Pill above, dropdown below so the
// candidate's current state reads as the headline and the action
// (change stage) sits as the secondary control. Cleaner than the
// previous side-by-side cramped row. Per Om 2026-06-09.
function StageCell({
  status,
  onChange,
  disabled,
}: {
  status: string;
  onChange: (s: string) => void;
  disabled: boolean;
}) {
  // Already-closed candidates don't need Reject/Withdraw shortcuts.
  const terminal = [
    "rejected",
    "rejected_post_trial",
    "withdrawn",
    "no_show_for_trial",
  ].includes(status);
  return (
    // Pill + Move select sit side-by-side (wrap on narrow tables)
    // instead of stacked — stacking made every pipeline row twice as
    // tall as it needed to be. Per Divya 2026-06-11 — "reduce the
    // white space in each row. Make it narrow."
    <div className="flex flex-wrap items-center gap-1.5">
      <StagePill status={status} />
      <select
        value={status}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-indigo-400 dark:hover:border-indigo-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50 cursor-pointer"
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            Move → {o.label}
          </option>
        ))}
      </select>
      {/* Explicit one-click terminal actions so HR doesn't have to hunt
          for them in the Move dropdown. Per ATS CRUD audit 2026-06-25. */}
      {!terminal && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange("rejected");
            }}
            disabled={disabled}
            className="rounded-md border border-rose-300 dark:border-rose-700 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange("withdrawn");
            }}
            disabled={disabled}
            className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Withdraw
          </button>
        </>
      )}
    </div>
  );
}

// Polished status pill — pretty label + status-specific color + dot
// indicator + uppercase tracking for at-a-glance reading. Replaces
// the previous "shows raw enum like no_show_for_trial in plain bg"
// look. Per Om 2026-06-09.
function StagePill({ status }: { status: string }) {
  const palette: Record<string, { bg: string; dot: string }> = {
    applied: {
      bg: "bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-900",
      dot: "bg-indigo-500",
    },
    shortlisted: {
      bg: "bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-900",
      dot: "bg-sky-500",
    },
    trial_scheduled: {
      bg: "bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900",
      dot: "bg-amber-500",
    },
    interview: {
      bg: "bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-900",
      dot: "bg-amber-500",
    },
    offered: {
      bg: "bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900",
      dot: "bg-purple-500",
    },
    accepted: {
      bg: "bg-fuchsia-100 dark:bg-fuchsia-950/60 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-200 dark:border-fuchsia-900",
      dot: "bg-fuchsia-500",
    },
    hired: {
      bg: "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900",
      dot: "bg-emerald-500",
    },
    joined: {
      bg: "bg-emerald-600 text-white border-emerald-700",
      dot: "bg-white",
    },
    rejected: {
      bg: "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900",
      dot: "bg-rose-500",
    },
    no_show_for_trial: {
      bg: "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900",
      dot: "bg-rose-500",
    },
    rejected_post_trial: {
      bg: "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900",
      dot: "bg-rose-500",
    },
    on_hold: {
      bg: "bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800",
      dot: "bg-yellow-500",
    },
    withdrawn: {
      bg: "bg-slate-100 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700",
      dot: "bg-slate-400",
    },
    no_show: {
      bg: "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900",
      dot: "bg-rose-500",
    },
  };

  const labels: Record<string, string> = {
    applied: "Applied",
    contacted: "Contacted",
    shortlisted: "Shortlisted",
    trial_scheduled: "Trial / Interview Scheduled",
    interview: "Trial / Interview Scheduled",
    offered: "Offered",
    accepted: "Accepted",
    hired: "Hired",
    joined: "Joined",
    rejected: "Rejected",
    no_show_for_trial: "No Show for Trial / Interview",
    rejected_post_trial: "Rejected Post Trial / Interview",
    on_hold: "Onhold",
    withdrawn: "Withdrawn",
    no_show: "No Show for Trial / Interview",
  };

  const tone = palette[status] || palette.applied;
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${tone.bg}`}
    >
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${tone.dot}`} />
      {labels[status] || status}
    </span>
  );
}

// Initials avatar — derives a deterministic indigo→purple gradient
// hue from the candidate's name so rows are visually distinguishable
// at a glance without needing real profile photos. Fallback "?"
// for unnamed candidates (rare — most rows have at least a name).
function CandidateAvatar({ name }: { name?: string | null }) {
  const initials = (() => {
    if (!name) return "?";
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  })();

  // Hash the name to one of a small palette of gradient pairs so the
  // same person always renders with the same color even after a
  // re-fetch / re-render.
  const gradients = [
    "from-indigo-500 to-purple-500",
    "from-sky-500 to-blue-500",
    "from-emerald-500 to-teal-500",
    "from-amber-500 to-orange-500",
    "from-rose-500 to-pink-500",
    "from-fuchsia-500 to-purple-500",
  ];
  let hash = 0;
  for (const c of name || "?") hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const grad = gradients[Math.abs(hash) % gradients.length];

  return (
    <div
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${grad} text-[10px] font-bold text-white shadow-sm`}
    >
      {initials}
    </div>
  );
}

// Notes modal — opens when admin clicks a candidate name in the
// pipeline table. Built per Divya's WhatsApp spec on 2026-06-09:
//   • Click name → opens (tooltip on hover for quick read)
//   • Notes editor with stage info at the top
//   • "Auto-Articulate" AI button to polish the raw text
//   • Each new entry gets stage-tagged automatically
// Saves via PUT /ats/employer/applicants/:id/note — same endpoint
// the applicant detail page uses.
function NotesModal({
  applicant,
  onClose,
  onSaved,
}: {
  applicant: Applicant;
  onClose: () => void;
  onSaved: (newNotes: string) => void;
}) {
  const [notes, setNotes] = useState(applicant.notes || "");
  const [saving, setSaving] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const stageLabel = stageDisplayLabel(applicant.status);

  // Append "[date · stage] " marker at the end of the notes textarea
  // so the next thing HR types gets timestamped + stage-tagged for
  // the audit trail. Previously this was a separate "Add new entry"
  // textarea, but the two-textarea pattern confused users (Himanshu
  // 2026-06-09 — "why two add new entry and existing notes"). Now a
  // single textarea with this helper button.
  function appendStageTag() {
    const now = new Date().toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    // Just the prefix marker — HR types their note after it. Empty
    // textarea: drop the tag at the top so cursor lands ready to type.
    // Non-empty: append two newlines + tag so it visually separates
    // from any earlier entry.
    const tag = `[${now} · ${stageLabel}] `;
    const merged = notes.trim() ? `${notes.trim()}\n\n${tag}` : tag;
    setNotes(merged);
  }

  async function polish() {
    const source = notes;
    if (!source.trim()) {
      setErr("Type something first, then tap Auto-Articulate.");
      return;
    }
    setPolishing(true);
    setErr(null);
    try {
      const r = await api<{ polished: string }>("/ats/employer/ai/polish-text", {
        method: "POST",
        body: { text: source },
      });
      setNotes(r.polished);
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string; error?: string }; message?: string };
      setErr(
        ex?.body?.message ||
          ex?.body?.error ||
          ex?.message ||
          "AI polish failed — try again."
      );
    } finally {
      setPolishing(false);
    }
  }

  async function save() {
    setSaving(true);
    setErr(null);
    // Single textarea now — what's in `notes` is what we save.
    // No more fold-in logic from the legacy newEntry box.
    try {
      await api(`/ats/employer/applicants/${applicant.id}/note`, {
        method: "PUT",
        body: { notes },
      });
      onSaved(notes);
    } catch (e: unknown) {
      const ex = e as { body?: { error?: string }; message?: string };
      setErr(ex?.body?.error || ex?.message || "Could not save notes");
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        {/* Header — candidate name + current stage pill so admin
            sees who they're writing about + at what stage. */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-wider text-slate-500">
              Notes for
            </div>
            <h3 className="mt-0.5 text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              {applicant.candidate?.name || "—"}
            </h3>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <span className="text-slate-500">Current stage:</span>
              <StagePill status={applicant.status} />
              {applicant.job?.title && (
                <span className="text-slate-500">· {applicant.job.title}</span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          {/* Single notes textarea — prefilled with prior content,
              edits replace, AI polishes the whole thing. Earlier we
              had two boxes (Existing + Add new entry) but users typed
              in the wrong one. Himanshu 2026-06-09 — collapsed to one. */}
          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Notes
              </span>
              {notes.trim() && (
                <span className="text-[10px] text-slate-400">
                  {notes.length} chars
                </span>
              )}
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={8}
              autoFocus
              placeholder={`e.g. "spoke on phone, confirmed trial on Saturday morning, has 2 years experience at Leela"`}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none whitespace-pre-wrap leading-relaxed"
            />
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={polish}
                disabled={polishing || saving}
                className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50"
                title="Use AI to polish the rough English into a professional note"
              >
                {polishing ? "✨ Polishing…" : "✨ Auto-Articulate (AI)"}
              </button>
              <button
                type="button"
                onClick={appendStageTag}
                disabled={saving}
                className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                title={`Insert "[today · ${stageLabel}] " marker at the end so the next thing you type is timestamped`}
              >
                + Add stage tag
              </button>
            </div>
          </div>

          {err && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {err}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save notes"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Name button with a styled hover-popover showing the candidate's
// notes. Replaces the small native browser tooltip — per Divya
// 2026-06-09 "on hovering name we see notes message in a popup".
// CSS group-hover handles show/hide without JS state.
function NameWithNotesHover({
  name,
  notes,
  onClick,
}: {
  name?: string | null;
  notes?: string | null;
  onClick: () => void;
}) {
  const hasNotes = !!(notes && notes.trim().length > 0);

  return (
    <div className="relative inline-block group">
      <button
        type="button"
        onClick={onClick}
        className="block text-left font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 transition focus:outline-none focus:underline"
      >
        {name || <span className="italic text-slate-400">(no name)</span>}
        {hasNotes && (
          <span className="ml-1.5 inline-block text-amber-500">📝</span>
        )}
      </button>

      {/* Right-side popover — anchors to the right of the name so it
          never overlaps the row above or below (previous "above" design
          had Zeeshan's popover covering Bindla's row — Himanshu
          2026-06-09 "hover does not look cool, make it"). Design:
          glass/blur card, single amber-gradient left edge bar as the
          only accent, no redundant header echo of the candidate name
          (it's right there to the left), small footer chip for the
          click-to-edit affordance. Slide-in from the left animates the
          popover unfurling from behind the name. */}
      {hasNotes && (
        <div className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 z-50 ml-3 hidden w-80 group-hover:block animate-in fade-in slide-in-from-left-2 duration-200">
          <div className="relative rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl shadow-slate-900/10 dark:shadow-black/50 ring-1 ring-slate-200 dark:ring-slate-700 pointer-events-auto overflow-hidden">
            <div className="flex">
              {/* Amber-gradient left edge — the only chrome. Doubles
                  as the spatial anchor pointing back to the name. */}
              <div className="w-1 bg-gradient-to-b from-amber-400 via-amber-500 to-amber-400 dark:from-amber-500 dark:via-amber-600 dark:to-amber-500" />
              <div className="flex-1 min-w-0 px-4 py-3">
                <div className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                  {notes}
                </div>
                <div className="mt-3 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center gap-1.5">
                  <span className="text-amber-500 dark:text-amber-400 text-xs">📝</span>
                  <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 dark:text-slate-500">
                    Click name to edit
                  </span>
                </div>
              </div>
            </div>
            {/* Left-pointing tail — small triangle on the left edge
                pointing back to the candidate name. Amber tip matches
                the left bar so the visual identity is consistent. */}
            <div
              className="absolute -left-[5px] top-1/2 -translate-y-1/2 h-2.5 w-2.5 bg-amber-400 dark:bg-amber-500"
              style={{ clipPath: "polygon(100% 0, 100% 100%, 0 50%)" }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// Amber warning chip surfaced next to the candidate's name when they
// have at least one OTHER no-show application at this company.
// Tooltip on hover spells out the manager's exact instruction so HR
// doesn't have to remember the convention. Divya 2026-06-10 — "admin
// should know his history that his trial was scheduled and he did not
// turn up".
function PriorNoShowChip() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-amber-400 dark:border-amber-700 bg-amber-100 dark:bg-amber-950/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0"
      title="This candidate previously no-showed for a trial on a different application. Review the history before scheduling another trial."
    >
      ⚠ Prior no-show
    </span>
  );
}

function stageDisplayLabel(status: string): string {
  const map: Record<string, string> = {
    applied: "Applied",
    contacted: "Contacted",
    shortlisted: "Shortlisted",
    trial_scheduled: "Trial / Interview Scheduled",
    interview: "Trial / Interview Scheduled",
    offered: "Offered",
    accepted: "Accepted",
    hired: "Hired",
    joined: "Joined",
    rejected: "Rejected",
    no_show_for_trial: "No Show for Trial / Interview",
    rejected_post_trial: "Rejected Post Trial / Interview",
    on_hold: "Onhold",
    withdrawn: "Withdrawn",
    no_show: "No Show for Trial / Interview",
  };
  return map[status] || status;
}
