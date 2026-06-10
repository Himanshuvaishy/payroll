"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { api, getAtsToken } from "@/lib/api";

// PDFs preview natively in a new tab; .docx / .doc download by default
// because the MIME type has no inline support in Chrome. Wrap those in
// the Microsoft Office Online viewer so the recruiter can read the
// resume in-browser instead of being forced to download every file.
// The viewer needs a full public URL — we serve /uploads/* without
// auth via nginx, so the viewer can fetch it directly.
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

type Detail = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  college: string | null;
  resume_url: string | null;
  headline: string | null;
  inserted_at: string;
  last_login_at: string | null;
  applications: Array<{ id: string; status: string; job_id: string }>;
};

type Job = {
  id: string;
  title: string;
  status: string;
};

// Humanized stage labels for the Existing applications list — keep in
// sync with /ats/employer/pipeline's stageDisplayLabel. Replaces the
// raw enum (e.g. "on_hold" → "Onhold", "no_show_for_trial" → "No Show
// for Trial") so the candidate's history reads as English.
const STAGE_LABELS: Record<string, string> = {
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

// Color palette mirrors the Pipeline + Applicants pages so a status
// pill reads the same wherever you see it in the ATS.
const STAGE_PILL: Record<string, string> = {
  applied: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  shortlisted: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  trial_scheduled: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  interview: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  offered: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  hired: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  joined: "bg-emerald-600 text-white",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  no_show_for_trial: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  rejected_post_trial: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  no_show: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  on_hold: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  withdrawn: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
};

export default function TalentPoolDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const router = useRouter();

  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // Open jobs at this employer; dropdown source for "Add to job".
  const [jobs, setJobs] = useState<Job[]>([]);
  const [pickedJob, setPickedJob] = useState<string>("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  // Inline "+ Create new job" flow — when the picker sentinel is
  // chosen, show a title input + Create button. The new job is
  // POSTed as a draft, then the candidate is auto-added to it.
  const [creatingJob, setCreatingJob] = useState(false);
  const [newJobTitle, setNewJobTitle] = useState("");
  const [savingNewJob, setSavingNewJob] = useState(false);
  const [newJobError, setNewJobError] = useState<string | null>(null);

  // Inline edit + delete on the candidate row itself. Mirrors the
  // applicant-detail CRUD so HR has a consistent surface across
  // both pages.
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editCollege, setEditCollege] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  function openEdit() {
    if (!data) return;
    setEditName(data.name || "");
    setEditPhone(data.phone || "");
    setEditEmail(data.email || "");
    setEditCollege(data.college || "");
    setEditErr(null);
    setEditing(true);
  }

  async function saveEdit() {
    if (!data) return;
    setSavingEdit(true);
    setEditErr(null);
    try {
      // Candidate fields (name/phone/email) go to the candidate
      // endpoint. College lives on CandidateProfile — needs a
      // separate endpoint when we add one; for v1 we only patch
      // the User fields, college edits happen via the import flow
      // re-running on a new resume.
      await api(`/ats/employer/candidates/${data.id}`, {
        method: "PUT",
        body: {
          name: editName.trim(),
          phone: editPhone.trim(),
          email: editEmail.trim() || null,
        },
      });
      // Reload to reflect server state (including any synthesized
      // phone updates) without trusting our local payload.
      const base =
        process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
        "/api/ats";
      const r = await fetch(`${base}/employer/talent-pool/${data.id}`, {
        headers: { authorization: `Bearer ${getAtsToken() || ""}` },
      });
      if (r.ok) {
        const body = (await r.json()) as { data: Detail };
        setData(body.data);
      }
      setEditing(false);
    } catch (e) {
      const er = e as { body?: { error?: string }; message?: string };
      setEditErr(er?.body?.error || er?.message || "Save failed");
    } finally {
      setSavingEdit(false);
    }
  }

  async function deleteCandidate() {
    if (!data) return;
    setDeleting(true);
    try {
      await api(`/ats/employer/candidates/${data.id}`, { method: "DELETE" });
      router.push("/ats/employer/talent-pool");
    } catch (e) {
      const er = e as { body?: { error?: string }; message?: string };
      setErr(er?.body?.error || er?.message || "Delete failed");
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  const apiBase =
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats";

  useEffect(() => {
    if (!id) return;
    async function load() {
      setLoading(true);
      setErr(null);
      try {
        const headers = { authorization: `Bearer ${getAtsToken() || ""}` };
        // Fetch candidate + open jobs in parallel — both are needed
        // before the page is interactive. Pull ALL jobs and let the
        // client filter, since the employer's job list is small and
        // the status=published filter previously dropped jobs that
        // were still in draft (HR sometimes adds candidates while
        // the JD is still being finalised).
        const [r, jr] = await Promise.all([
          fetch(`${apiBase}/employer/talent-pool/${id}`, { headers }),
          fetch(`${apiBase}/employer/jobs`, { headers }),
        ]);
        if (!r.ok) throw new Error(`Candidate: HTTP ${r.status}`);
        const body = (await r.json()) as { data: Detail };
        setData(body.data);

        if (jr.ok) {
          const jbody = (await jr.json()) as { data: Job[] };
          // Show published + draft; hide closed/archived which aren't
          // sensible destinations.
          const open = (jbody.data || []).filter(
            (j) => j.status === "published" || j.status === "draft"
          );
          setJobs(open);
          if (open.length > 0) setPickedJob(open[0].id);
        }
      } catch (e) {
        setErr((e as Error).message || "Couldn't load candidate");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [id, apiBase]);

  async function addToJob() {
    if (!pickedJob || !id) return;
    setAdding(true);
    setAddError(null);

    // "Other (Decide later)" sentinel hits a dedicated endpoint that
    // get-or-creates the per-company catch-all draft job and adds
    // the candidate to it in one round trip. Same response shape as
    // /add-to-job so the success branch below is unchanged.
    const path =
      pickedJob === "__other__"
        ? `${apiBase}/employer/talent-pool/${id}/add-to-other`
        : `${apiBase}/employer/talent-pool/${id}/add-to-job`;
    const body =
      pickedJob === "__other__"
        ? JSON.stringify({})
        : JSON.stringify({ job_id: pickedJob });

    try {
      const r = await fetch(path, {
        method: "POST",
        headers: {
          authorization: `Bearer ${getAtsToken() || ""}`,
          "content-type": "application/json",
        },
        body,
      });
      if (!r.ok) {
        let msg = `Couldn't add to job (HTTP ${r.status})`;
        try {
          const errBody = await r.json();
          msg = (errBody.message as string) || (errBody.error as string) || msg;
        } catch {
          // fall through
        }
        setAddError(msg);
        return;
      }
      const respBody = (await r.json()) as {
        data: { application_id: string; job_id: string; candidate_id: string };
      };
      // Jump straight to the application detail — that's the new
      // canonical home for this candidate now that they're a real
      // applicant.
      router.push(`/ats/employer/applicants/${respBody.data.application_id}`);
    } catch (e) {
      setAddError((e as Error).message || "Couldn't add to job");
    } finally {
      setAdding(false);
    }
  }

  // Create a new job inline + immediately add this candidate to it.
  // The job is created as a draft (employer can promote to published
  // later from the Jobs page). After both calls succeed we jump to
  // the new application's detail page, same as the regular add flow.
  async function createJobAndAdd() {
    const title = newJobTitle.trim();
    if (!title || !id) return;
    setSavingNewJob(true);
    setNewJobError(null);
    try {
      const headers = {
        authorization: `Bearer ${getAtsToken() || ""}`,
        "content-type": "application/json",
      };

      // 1) Create the job — status defaults to "draft" on the server.
      const jr = await fetch(`${apiBase}/employer/jobs`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title, status: "draft" }),
      });
      if (!jr.ok) {
        let msg = `Couldn't create job (HTTP ${jr.status})`;
        try {
          const body = await jr.json();
          msg = (body.message as string) || (body.error as string) || msg;
        } catch {
          /* keep generic */
        }
        setNewJobError(msg);
        return;
      }
      const jbody = (await jr.json()) as { data: { id: string; title: string } };

      // 2) Add candidate to the brand-new job.
      const ar = await fetch(`${apiBase}/employer/talent-pool/${id}/add-to-job`, {
        method: "POST",
        headers,
        body: JSON.stringify({ job_id: jbody.data.id }),
      });
      if (!ar.ok) {
        let msg = `Couldn't add candidate (HTTP ${ar.status})`;
        try {
          const body = await ar.json();
          msg = (body.message as string) || (body.error as string) || msg;
        } catch {
          /* keep generic */
        }
        setNewJobError(msg);
        return;
      }
      const abody = (await ar.json()) as {
        data: { application_id: string; job_id: string; candidate_id: string };
      };

      // 3) Jump straight to the new application detail.
      router.push(`/ats/employer/applicants/${abody.data.application_id}`);
    } catch (e) {
      setNewJobError((e as Error).message || "Couldn't create job");
    } finally {
      setSavingNewJob(false);
    }
  }

  if (loading) {
    return <div className="text-sm text-slate-500">Loading…</div>;
  }

  if (err || !data) {
    return (
      <div className="space-y-4">
        <Link
          href="/ats/employer/talent-pool"
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to talent pool
        </Link>
        <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err || "Candidate not found"}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 max-w-3xl">
      <Link
        href="/ats/employer/talent-pool"
        className="inline-block text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← Back to talent pool
      </Link>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
        {editing ? (
          // ── Edit mode ──
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Edit candidate
              </h2>
              <button
                onClick={() => setEditing(false)}
                disabled={savingEdit}
                className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                Cancel
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <DetailEditField label="Name" value={editName} onChange={setEditName} />
              <DetailEditField label="Phone" value={editPhone} onChange={setEditPhone} placeholder="+91…" />
              <DetailEditField label="Email" value={editEmail} onChange={setEditEmail} type="email" span2 />
              <DetailEditField
                label="Latest education"
                value={editCollege}
                onChange={setEditCollege}
                placeholder="(read-only — update via a fresh resume import)"
                span2
                disabled
              />
            </div>
            {editErr && (
              <div className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {editErr}
              </div>
            )}
            <div className="flex gap-2">
              <button
                onClick={saveEdit}
                disabled={savingEdit}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {savingEdit ? "Saving…" : "Save changes"}
              </button>
              <button
                onClick={() => setEditing(false)}
                disabled={savingEdit}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Header — name + meta on one tight row, actions in a
                single button row to the right. Compacted 2026-06-09
                per Himanshu — earlier hero was tall and airy. */}
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {data.name || "(no name)"}
                </h1>
                <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {data.headline && (
                    <span className="text-slate-600 dark:text-slate-400">
                      {data.headline}
                    </span>
                  )}
                  {data.headline && <span>·</span>}
                  <span>
                    Imported {new Date(data.inserted_at).toLocaleString("en-IN")}
                  </span>
                </div>
              </div>
              {/* Actions in one row, all small. Open resume sits to the
                  left of Edit/Delete because it's the most-clicked CTA
                  on this page. */}
              <div className="flex items-center gap-1.5 shrink-0">
                {data.resume_url && (
                  <a
                    href={viewableResumeUrl(data.resume_url)}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    📎 Resume
                  </a>
                )}
                <button
                  onClick={openEdit}
                  className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  ✏️ Edit
                </button>
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="rounded-md border border-rose-300 dark:border-rose-700 bg-white dark:bg-rose-950/20 px-2.5 py-1 text-xs text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                >
                  🗑 Delete
                </button>
              </div>
            </div>

            {/* Phone / Email / Education in a 3-column grid on wider
                screens (was 2-col with Education spanning both) — fits
                everything on one row on desktop, stacks on mobile. */}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Phone" value={data.phone} mono />
              <Field label="Email" value={data.email} mono />
              <Field label="Latest education" value={data.college} />
            </div>
          </>
        )}

        {/* Add-to-job panel — visible only when there's at least one
            published job at this employer. Lets the employer push this
            sourced candidate into a real hiring pipeline in one click.
            After success we jump to the application detail page so the
            employer can immediately review/move the status. */}
        <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Add to a job
          </div>
          {/* Inline "create new job" mode — title input + Create
              button. Submitting creates the job as a draft AND adds
              the candidate in a single user gesture. */}
          {creatingJob ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  autoFocus
                  type="text"
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void createJobAndAdd();
                    }
                    if (e.key === "Escape") {
                      setCreatingJob(false);
                      setNewJobError(null);
                    }
                  }}
                  placeholder="New job title (e.g. Kitchen Helper)"
                  className="flex-1 min-w-[200px] rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  onClick={createJobAndAdd}
                  disabled={!newJobTitle.trim() || savingNewJob}
                  className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
                >
                  {savingNewJob ? "Creating…" : "Create job & add"}
                </button>
                <button
                  onClick={() => {
                    setCreatingJob(false);
                    setNewJobTitle("");
                    setNewJobError(null);
                  }}
                  className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
              </div>
              {newJobError && (
                <div className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {newJobError}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Job is created as a draft — you can flesh out the description and
                publish it later from the Jobs page.
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pickedJob}
                onChange={(e) => {
                  if (e.target.value === "__create_new__") {
                    setCreatingJob(true);
                    return;
                  }
                  setPickedJob(e.target.value);
                }}
                className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                {jobs.length === 0 && <option value="">Pick a job</option>}
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                    {j.status === "draft" ? " (draft)" : ""}
                  </option>
                ))}
                {/* "Other / Decide later" bucket — backend lazily
                    creates a catch-all per-company draft job the
                    first time it's picked. Useful when HR wants to
                    source the candidate but hasn't decided on the
                    specific role yet. The applicant still shows up
                    on Pipeline + Applicants (under "Other") so it
                    doesn't get lost. Divya 2026-06-10. */}
                <option value="__other__">🤷 Other (Decide later)</option>
                <option value="__create_new__">➕ Create new job…</option>
              </select>
              {(jobs.length > 0 || pickedJob === "__other__") && (
                <button
                  onClick={addToJob}
                  disabled={!pickedJob || adding}
                  className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
                >
                  {adding ? "Adding…" : "➕ Add to job"}
                </button>
              )}
            </div>
          )}
          {addError && (
            <div className="mt-2 rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {addError}
            </div>
          )}
          <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
            Adding moves the candidate to the job&apos;s pipeline with status
            &quot;applied&quot;.
          </p>
        </div>

        {/* Existing applications — humanized status + job title (looked
            up from the jobs we already fetched) instead of the raw
            UUID + enum we used to show. Falls back to "Application
            <short-id>" only when the application's job isn't in the
            current open-jobs list (e.g. the job was closed). */}
        {data.applications.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Existing applications ({data.applications.length})
            </div>
            <ul className="space-y-1 text-sm">
              {data.applications.map((a) => {
                const job = jobs.find((j) => j.id === a.job_id);
                const label =
                  job?.title || `Application ${a.id.slice(0, 6)}…`;
                const stageLabel = STAGE_LABELS[a.status] || a.status;
                const pill = STAGE_PILL[a.status] || STAGE_PILL.applied;
                return (
                  <li
                    key={a.id}
                    className="flex items-center justify-between gap-2 py-0.5"
                  >
                    <Link
                      href={`/ats/employer/applicants/${a.id}`}
                      className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline truncate min-w-0"
                    >
                      {label}
                    </Link>
                    <span
                      className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${pill}`}
                    >
                      {stageLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {/* Delete-confirm modal — soft-delete via User.active=false.
          Candidate disappears from the talent pool but applications
          + resume stay on file for audit. */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Remove from talent pool?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <strong>{data.name || "This candidate"}</strong> will be hidden
              from the talent pool. Their existing applications and the
              uploaded resume stay on file for audit. A platform admin can
              reactivate the candidate later if needed.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={deleteCandidate}
                disabled={deleting}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-medium text-white hover:bg-rose-400 disabled:opacity-60"
              >
                {deleting ? "Removing…" : "Remove"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  mono,
  span2,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
  span2?: boolean;
}) {
  return (
    <div className={span2 ? "sm:col-span-2" : ""}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div
        className={`mt-0.5 text-sm ${
          value ? "text-slate-800 dark:text-slate-200" : "italic text-slate-400"
        } ${mono ? "font-mono text-[13px]" : ""} truncate`}
        title={value || undefined}
      >
        {value || "—"}
      </div>
    </div>
  );
}

function DetailEditField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  span2,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  span2?: boolean;
  disabled?: boolean;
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
        disabled={disabled}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
      />
    </label>
  );
}
