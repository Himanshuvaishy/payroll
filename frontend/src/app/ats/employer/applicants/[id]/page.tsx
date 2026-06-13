"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateLong } from "@/lib/dates";
import { WhatsAppPhone } from "@/components/wa-phone";

// PDFs preview natively in a new tab; .docx / .doc download by default
// because the MIME type has no inline support in Chrome. Wrap those in
// the Microsoft Office Online viewer so the recruiter reads the resume
// in-browser. Mirrors the talent-pool detail page so the "📎 Resume"
// button behaves the same everywhere. /uploads/* is served without auth.
function viewableResumeUrl(resumeUrl: string): string {
  const ext = resumeUrl.split("?")[0].toLowerCase().split(".").pop() || "";
  if (ext === "docx" || ext === "doc") {
    const fullUrl = resumeUrl.startsWith("http")
      ? resumeUrl
      : (typeof window !== "undefined" ? window.location.origin : "") + resumeUrl;
    return (
      "https://view.officeapps.live.com/op/view.aspx?src=" +
      encodeURIComponent(fullUrl)
    );
  }
  return resumeUrl;
}

type Applicant = {
  id: string;
  status: string;
  cover_letter?: string;
  notes?: string;
  joined_at?: string | null;
  payroll_employee_id?: number | null;
  payroll_employee_code?: string | null;
  // Snapshot of the resume the candidate applied with — copied onto the
  // application at apply / add-to-job time so it survives even if the
  // candidate later re-uploads a different file on their profile.
  resume_url_snapshot?: string | null;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
  inserted_at?: string;
};

// Candidate profile blob from the /show endpoint. Carries the live
// resume_url, used as a fallback when the application has no snapshot
// (e.g. older rows added before the snapshot field existed).
type CandidateProfile = { resume_url?: string | null };

const ONBOARDABLE = ["accepted", "offered", "hired"];

export default function ApplicantDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  // Prior applications by the same candidate at this company. The
  // /show endpoint returns these so the admin can see "this person
  // no-showed for a trial 2 weeks ago" before deciding what to do
  // with the current row. Added 2026-06-09 (replaces the reverted
  // auto-blacklist rule).
  const [history, setHistory] = useState<Applicant[]>([]);
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);

  // Edit / delete CRUD state. Edit mode swaps the read-only header
  // into an inline form; delete shows a confirm dialog before
  // soft-deleting (status="withdrawn") the application.
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editJobId, setEditJobId] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Jobs list for the Edit-mode Job dropdown. Lazy-loaded on first
  // openEdit() so we don't pay a request for candidates HR never
  // edits. Includes the "Other (Decide later)" catch-all so HR can
  // park someone there or move them out of it.
  // Divya 2026-06-10.
  const [jobs, setJobs] = useState<Array<{ id: string; title: string }>>([]);
  const [jobsLoaded, setJobsLoaded] = useState(false);

  // 2026-06-09 — manager-requested pipeline rename. Each entry is a
  // [enum_value, display_label] tuple so the dropdown shows the
  // pretty label but submits the raw status value.
  const STATUS_OPTIONS: Array<[string, string]> = [
    ["applied", "Applied"],
    ["shortlisted", "Shortlisted"],
    ["trial_scheduled", "Trial Scheduled"],
    ["offered", "Offered"],
    ["accepted", "Accepted"],
    ["hired", "Hired"],
    ["joined", "Joined"],
    ["rejected", "Rejected"],
    ["no_show_for_trial", "No Show for Trial"],
    ["rejected_post_trial", "Rejected Post Trial"],
    ["on_hold", "Onhold"],
    ["withdrawn", "Withdrawn"],
  ];

  async function reload() {
    setLoading(true);
    try {
      const r = await api<{
        data: Applicant;
        history?: Applicant[];
        candidate_profile?: CandidateProfile | null;
      }>(`/ats/employer/applicants/${params.id}`);
      setApplicant(r.data);
      setHistory(r.history || []);
      setProfile(r.candidate_profile || null);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string } };
      setError(err?.body?.error || "Could not load applicant");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  // When entering edit mode, seed the form fields from the current row.
  // Also lazy-load the company's job list for the Job dropdown so HR
  // can reassign a "Decide later" candidate to a specific role.
  function openEdit() {
    if (!applicant) return;
    setEditName(applicant.candidate?.name || "");
    setEditPhone(applicant.candidate?.phone || "");
    setEditEmail(applicant.candidate?.email || "");
    setEditStatus(applicant.status);
    setEditNotes(applicant.notes || "");
    setEditJobId(applicant.job?.id || "");
    setEditing(true);

    if (!jobsLoaded) {
      void api<{ data: Array<{ id: string; title: string }> }>(
        "/ats/employer/jobs"
      )
        .then((r) => {
          setJobs(r.data || []);
          setJobsLoaded(true);
        })
        .catch(() => {
          // Soft-fail: dropdown will show only the current job. HR can
          // retry by re-opening the edit form.
        });
    }
  }

  // Save: parallelize candidate-patch + status-change + notes-change
  // since they hit different endpoints. Any single failure surfaces an
  // error and keeps edit mode open so the user can retry / fix.
  async function saveEdit() {
    if (!applicant) return;
    setSaving(true);
    setError(null);
    try {
      const requests: Promise<unknown>[] = [];

      // Candidate fields — patch if any changed
      const cFieldsChanged =
        editName !== (applicant.candidate?.name || "") ||
        editPhone !== (applicant.candidate?.phone || "") ||
        editEmail !== (applicant.candidate?.email || "");
      if (cFieldsChanged && applicant.candidate?.id) {
        requests.push(
          api(`/ats/employer/candidates/${applicant.candidate.id}`, {
            method: "PUT",
            body: { name: editName, phone: editPhone, email: editEmail },
          })
        );
      }

      // Status change — only if it actually differs.
      if (editStatus !== applicant.status) {
        requests.push(
          api(`/ats/employer/applicants/${applicant.id}/status`, {
            method: "PUT",
            body: { status: editStatus },
          })
        );
      }

      // Notes — only if changed.
      if (editNotes !== (applicant.notes || "")) {
        requests.push(
          api(`/ats/employer/applicants/${applicant.id}/note`, {
            method: "PUT",
            body: { notes: editNotes },
          })
        );
      }

      // Job reassignment — only if HR picked a different job in the
      // dropdown (mainly used to move "Other (Decide later)" candidates
      // to the real role once decided).
      if (editJobId && editJobId !== (applicant.job?.id || "")) {
        requests.push(
          api(`/ats/employer/applicants/${applicant.id}/job`, {
            method: "PUT",
            body: { job_id: editJobId },
          })
        );
      }

      await Promise.all(requests);
      setEditing(false);
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // permanent=false → soft remove (status=withdrawn, stays in the
  // candidate's history). permanent=true → hard delete: the
  // application + its interviews/answers vanish entirely, so the
  // candidate's "Previous applications" stays clean. Candidate
  // profile + resume are never touched either way.
  async function deleteApplication(permanent = false) {
    if (!applicant) return;
    setDeleting(true);
    try {
      await api(
        `/ats/employer/applicants/${applicant.id}${permanent ? "?mode=permanent" : ""}`,
        { method: "DELETE" }
      );
      router.push("/ats/employer/applicants");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Delete failed");
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading && !applicant) return <div className="text-sm text-slate-500">Loading…</div>;
  if (error || !applicant) {
    return (
      <div className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
        {error || "Not found"}.{" "}
        <Link href="/ats/employer/applicants" className="underline">
          Back to list
        </Link>
      </div>
    );
  }

  const a = applicant;
  const canOnboard = ONBOARDABLE.includes(a.status);
  const alreadyJoined = a.status === "joined";

  return (
    <div className="space-y-3">
      <Link
        href="/ats/employer/applicants"
        className="inline-block text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← All applicants
      </Link>

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4">
        {editing ? (
          // ── Edit mode ──
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Edit candidate
              </h2>
              <button
                onClick={() => setEditing(false)}
                disabled={saving}
                className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
            {alreadyJoined && (
              <div className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                This candidate has already joined. Name / Phone / Email
                changes also update their payroll employee record. Job
                is locked — to move them to a different role, do it from
                <em> /admin/employees</em>.
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <EditField label="Name" value={editName} onChange={setEditName} />
              <EditField label="Phone" value={editPhone} onChange={setEditPhone} placeholder="+91…" />
              <EditField label="Email" value={editEmail} onChange={setEditEmail} type="email" span2 />
              {/* Job — lets HR reassign the applicant to a different
                  role. Main use case: candidates added via "Other
                  (Decide later)" bucket from the talent pool. */}
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Job
                </span>
                <select
                  value={editJobId}
                  onChange={(e) => setEditJobId(e.target.value)}
                  disabled={alreadyJoined}
                  title={alreadyJoined ? "Cannot change job after candidate joined" : undefined}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {/* Always include the current job so the dropdown
                      isn't blank if /jobs hasn't loaded or doesn't
                      include this job (e.g. closed job). */}
                  {applicant?.job?.id &&
                    !jobs.some((j) => j.id === applicant.job?.id) && (
                      <option value={applicant.job.id}>
                        {applicant.job.title || "(current job)"}
                      </option>
                    )}
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title}
                    </option>
                  ))}
                </select>
                {!jobsLoaded && (
                  <span className="mt-1 block text-[10px] text-slate-500">
                    Loading jobs…
                  </span>
                )}
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Status
                </span>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {STATUS_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Notes
                  </span>
                  {/* Auto-Articulate button — sends the current notes
                      through Anthropic Haiku and replaces the value
                      with polished English. Per Divya 2026-06-09:
                      type in English or Hindi, click button → AI
                      fixes spellings + punctuation + grammar without
                      changing facts. */}
                  <AiPolishButton
                    text={editNotes}
                    onPolished={(polished) => setEditNotes(polished)}
                  />
                </div>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Internal notes — interview feedback, references, etc. Type in English or Hindi, then ✨ Auto-Articulate."
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>
            </div>
            <div className="flex gap-2">
              <button
                onClick={saveEdit}
                disabled={saving}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
              <button
                onClick={() => setEditing(false)}
                disabled={saving}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          // ── View mode ──
          // Compact header — name + meta + actions in three tight
          // visual rows instead of the airy three-deep stack. Status
          // pill uses the same humanized label + palette as Pipeline
          // / Applicants so "on_hold" reads "Onhold" everywhere.
          // Himanshu 2026-06-09 — "make this more compact".
          <>
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
                  {a.candidate?.name || "—"}
                </h1>
                <div className="mt-1 flex items-center gap-2 flex-wrap text-xs">
                  <WhatsAppPhone phone={a.candidate?.phone} size="sm" />
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-600 dark:text-slate-400 break-all">
                    {a.candidate?.email || "no email"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Applied for <strong className="text-slate-800 dark:text-slate-200">{a.job?.title || "—"}</strong>
                  {a.inserted_at && ` · ${formatDateLong(a.inserted_at)}`}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                <span
                  className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                    alreadyJoined
                      ? "bg-emerald-600 text-white"
                      : historyStatusClass(a.status)
                  }`}
                >
                  {alreadyJoined
                    ? `✓ Joined · ${a.payroll_employee_code || ""}`
                    : historyStatusLabel(a.status)}
                </span>
                <div className="flex items-center gap-1.5 text-xs">
                  {(() => {
                    // Prefer the application's resume snapshot; fall back
                    // to the candidate profile's current resume. Same
                    // "📎 Resume" affordance as the talent-pool page so
                    // HR can open the resume from Applicants / Pipeline
                    // too. Himanshu 2026-06-13.
                    const resumeUrl = a.resume_url_snapshot || profile?.resume_url;
                    return resumeUrl ? (
                      <a
                        href={viewableResumeUrl(resumeUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                        title="Open the candidate's resume"
                      >
                        📎 Resume
                      </a>
                    ) : null;
                  })()}
                  <button
                    onClick={openEdit}
                    className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                    title={
                      alreadyJoined
                        ? "Edit candidate details / notes (job + status are locked once joined)"
                        : "Edit candidate"
                    }
                  >
                    ✏️ Edit
                  </button>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-md border border-rose-300 dark:border-rose-700 bg-white dark:bg-rose-950/20 px-2.5 py-1 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                    title={
                      alreadyJoined
                        ? "Remove from ATS pipeline — the payroll employee record stays"
                        : "Remove from this job's pipeline"
                    }
                  >
                    🗑 Delete
                  </button>
                </div>
              </div>
            </div>

            {a.cover_letter && (
              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Cover letter
                </div>
                <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {a.cover_letter}
                </p>
              </div>
            )}

            {a.notes && (
              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Notes
                </div>
                <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {a.notes}
                </p>
              </div>
            )}

            {/* Prior application history at THIS company. Surfaces
                trial outcomes ("No Show for Trial", "Rejected Post
                Trial", etc.) from earlier attempts so the admin can
                decide whether to give the candidate another trial
                or not. Manager — Divya 2026-06-09: "the candidate
                can apply again but the admin should know his
                history". */}
            {history.length > 0 && (
              <div className="mt-6 border-t border-slate-200 dark:border-slate-700 pt-4">
                {hasPriorNoShow(history) && (
                  <div className="mb-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    ⚠ This candidate previously{" "}
                    <span className="font-semibold">no-showed for a trial</span>{" "}
                    on a different application. Review the history below before
                    scheduling another trial.
                  </div>
                )}
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Previous applications by this candidate ({history.length})
                </div>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {history.map((h) => (
                    <li
                      key={h.id}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {h.job?.title || "—"}
                        </span>
                        {h.inserted_at && (
                          <span className="ml-2 text-slate-500 dark:text-slate-500">
                            · applied {formatDateLong(h.inserted_at)}
                          </span>
                        )}
                      </div>
                      <span
                        className={`shrink-0 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${historyStatusClass(h.status)}`}
                      >
                        {historyStatusLabel(h.status)}
                      </span>
                      <Link
                        href={`/ats/employer/applicants/${h.id}`}
                        className="shrink-0 text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Open →
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>

      {/* Delete-confirm overlay. Soft-delete: flips status to
          "withdrawn" so the row drops off active lists but stays
          for audit. Joined candidates can also be removed from the
          ATS pipeline here — their payroll employee record is
          untouched (lives in /admin/employees, not in the ATS row).
          Divya 2026-06-10. */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Remove {a.candidate?.name || "this candidate"}?
            </h3>
            <div className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
              <p>
                <strong className="text-slate-800 dark:text-slate-200">Mark withdrawn</strong>{" "}
                — drops off active lists but stays in the candidate&apos;s
                history (&quot;Previous applications&quot;). Reversible by
                changing status back.
              </p>
              <p>
                <strong className="text-rose-700 dark:text-rose-400">Delete permanently</strong>{" "}
                — erases this application + its interviews completely. No
                trace in history. Use for demo/test imports or true
                mistakes. The candidate&apos;s profile and resume stay in
                the system.
              </p>
            </div>
            {alreadyJoined && (
              <p className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                <strong>Note:</strong> this candidate has already joined.
                Either option only cleans up the ATS pipeline — their
                payroll employee record stays intact in{" "}
                <em>/admin/employees</em>. Use that page if you also need to
                resign / archive the employee.
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => deleteApplication(false)}
                disabled={deleting}
                className="rounded-lg border border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60"
              >
                {deleting ? "Working…" : "Mark withdrawn"}
              </button>
              <button
                onClick={() => deleteApplication(true)}
                disabled={deleting}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {deleting ? "Working…" : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* The Mark-as-Joined banner — only when status is onboard-able */}
      {canOnboard && (
        <div className="rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/20 p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-sm font-bold text-indigo-900 dark:text-indigo-200">
                📥 Ready to onboard
              </div>
              <p className="mt-1 text-xs text-indigo-800 dark:text-indigo-300">
                When {a.candidate?.name?.split(" ")[0] || "the candidate"} shows
                up for day 1, click below to create their employee record in
                payroll — they'll get an OTP login link via WhatsApp.
              </p>
            </div>
            <button
              onClick={() => setShowDialog(true)}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-bold shadow-sm transition"
            >
              ✅ Mark as Joined → Payroll
            </button>
          </div>
        </div>
      )}

      {alreadyJoined && a.payroll_employee_id && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20 p-5">
          <div className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
            ✓ Onboarded as {a.payroll_employee_code}
            {a.joined_at && ` on ${formatDateLong(a.joined_at)}`}
          </div>
          <Link
            href={`/admin/employees/${a.payroll_employee_id}`}
            className="mt-2 inline-block text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            View employee profile →
          </Link>
        </div>
      )}

      {showDialog && (
        <OnboardDialog
          applicant={a}
          onClose={() => setShowDialog(false)}
          onSuccess={async (employeeId, employeeCode) => {
            setShowDialog(false);
            // Refresh data + alert
            await reload();
            const goToPayroll = window.confirm(
              `Onboarded as ${employeeCode}. Open their payroll profile now?`
            );
            if (goToPayroll) {
              router.push(`/admin/employees/${employeeId}`);
            }
          }}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────
// OnboardDialog
// ──────────────────────────────────────────────────────────────────────

function OnboardDialog({
  applicant,
  onClose,
  onSuccess,
}: {
  applicant: Applicant;
  onClose: () => void;
  onSuccess: (employeeId: number, employeeCode: string) => void;
}) {
  const [team, setTeam] = useState("kitchen");
  const [shift, setShift] = useState("morning");
  const [salary, setSalary] = useState("");
  const [doj, setDoj] = useState(() => new Date().toISOString().slice(0, 10));
  const [position, setPosition] = useState(applicant.job?.title || "");
  const [empCode, setEmpCode] = useState("…");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: { employee_code: string } }>(
      "/ats/employer/applicants/preview-employee-code"
    )
      .then((r) => setEmpCode(r.data.employee_code))
      .catch(() => setEmpCode("TSH-???"));
  }, []);

  // Default shift follows team — saves a click.
  useEffect(() => {
    if (team === "kitchen") setShift("morning");
    else if (team === "tech") setShift("tech");
    else if (team === "hr" || team === "ops") setShift("ops");
  }, [team]);

  async function submit() {
    setSubmitting(true);
    setErr(null);
    try {
      const r = await api<{
        ok: boolean;
        employee: { id: number; employee_code: string };
      }>(`/ats/employer/applicants/${applicant.id}/onboard`, {
        method: "POST",
        body: {
          team,
          shift,
          date_of_joining: doj,
          position,
          salary: salary || null,
          employee_code: empCode,
          send_welcome_sms: true,
          company_id: 1,
        },
      });
      onSuccess(r.employee.id, r.employee.employee_code);
    } catch (e: unknown) {
      const error = e as { body?: { error?: string; hint?: string } };
      setErr(
        error?.body?.hint || error?.body?.error || "Onboard failed — try again"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Onboard {applicant.candidate?.name?.split(" ")[0]} to payroll
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Creates their employee record + WhatsApp's a login link.
          </p>
        </div>

        <div className="px-5 py-4 space-y-4">
          <Field label="Name" value={applicant.candidate?.name || "—"} readOnly />
          <Field label="Phone" value={applicant.candidate?.phone || "—"} readOnly />

          <div className="grid grid-cols-2 gap-3">
            <Field label="Employee code" value={empCode} readOnly />
            <FieldDate label="Joining date" value={doj} onChange={setDoj} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FieldSelect
              label="Team"
              value={team}
              onChange={setTeam}
              options={[
                { value: "kitchen", label: "Kitchen" },
                { value: "tech", label: "Tech" },
                { value: "hr", label: "HR / Ops" },
              ]}
            />
            <FieldSelect
              label="Shift"
              value={shift}
              onChange={setShift}
              options={[
                { value: "morning", label: "Morning" },
                { value: "evening", label: "Evening" },
                { value: "tech", label: "Tech (9-6)" },
                { value: "ops", label: "Ops (9-6)" },
              ]}
            />
          </div>

          <Field
            label="Position"
            value={position}
            onChange={setPosition}
            placeholder="e.g. Commis Chef"
          />

          <Field
            label="Salary (₹ / month)"
            value={salary}
            onChange={setSalary}
            placeholder="35000"
            type="number"
          />

          <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-700 pt-3">
            ☑ A WhatsApp welcome message with OTP login link will be sent.
          </div>

          {err && (
            <div className="rounded border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-300">
              {err}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50"
          >
            {submitting ? "Onboarding…" : "Onboard to Payroll →"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  readOnly,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        readOnly={readOnly}
        placeholder={placeholder}
        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${
          readOnly
            ? "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400"
            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        }`}
      />
    </label>
  );
}

function FieldDate({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function FieldSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// Small inline-edit text input used inside the applicant detail
// edit panel. Matches the visual style of the OnboardDialog's Field
// helper but stays scoped to this file so import surface is clean.
function EditField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  span2,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  span2?: boolean;
}) {
  return (
    <label className={`block ${span2 ? "sm:col-span-2" : ""}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

// Auto-Articulate button — calls the AI polish endpoint and replaces
// the parent's text state with the cleaned-up version. Inline state
// for "polishing…" + error so we don't pollute the page-level error
// banner. Per Divya 2026-06-09 — works for English + Hindi notes.
function AiPolishButton({
  text,
  onPolished,
}: {
  text: string;
  onPolished: (polished: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function polish() {
    setErr(null);
    if (!text.trim()) {
      setErr("Type something first.");
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ polished: string }>("/ats/employer/ai/polish-text", {
        method: "POST",
        body: { text },
      });
      onPolished(r.polished);
    } catch (e: unknown) {
      const ex = e as { body?: { message?: string; error?: string }; message?: string };
      setErr(
        ex?.body?.message || ex?.body?.error || ex?.message || "AI polish failed"
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {err && <span className="text-[10px] text-rose-600 dark:text-rose-400">{err}</span>}
      <button
        type="button"
        onClick={polish}
        disabled={busy}
        title="AI polish — fixes spelling, grammar, punctuation (English + Hindi)"
        className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-[10px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 disabled:opacity-50"
      >
        {busy ? "✨ Polishing…" : "✨ Auto-Articulate"}
      </button>
    </div>
  );
}

// Helpers for the "Previous applications" history section. Trial-flow
// failures get a rose pill + the amber warning banner above the list.
function hasPriorNoShow(history: { status: string }[]): boolean {
  return history.some(
    (h) => h.status === "no_show_for_trial" || h.status === "no_show"
  );
}

function historyStatusLabel(status: string): string {
  const map: Record<string, string> = {
    applied: "Applied",
    shortlisted: "Shortlisted",
    trial_scheduled: "Trial Scheduled",
    interview: "Trial Scheduled",
    offered: "Offered",
    accepted: "Accepted",
    hired: "Hired",
    joined: "Joined ✓",
    rejected: "Rejected",
    no_show_for_trial: "No Show for Trial",
    rejected_post_trial: "Rejected Post Trial",
    on_hold: "Onhold",
    withdrawn: "Withdrawn",
    no_show: "No Show",
  };
  return map[status] || status;
}

function historyStatusClass(status: string): string {
  if (status === "joined") return "bg-emerald-600 text-white";
  if (
    status === "no_show_for_trial" ||
    status === "no_show" ||
    status === "rejected_post_trial"
  ) {
    return "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300";
  }
  if (status === "rejected" || status === "withdrawn") {
    return "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400";
  }
  if (status === "hired" || status === "accepted") {
    return "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "trial_scheduled" || status === "interview") {
    return "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300";
  }
  if (status === "on_hold") {
    return "bg-yellow-100 dark:bg-yellow-900/40 text-yellow-800 dark:text-yellow-300";
  }
  return "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300";
}
