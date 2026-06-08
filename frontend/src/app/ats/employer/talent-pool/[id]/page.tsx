"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { api, getAtsToken } from "@/lib/api";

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
    try {
      const r = await fetch(`${apiBase}/employer/talent-pool/${id}/add-to-job`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${getAtsToken() || ""}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ job_id: pickedJob }),
      });
      if (!r.ok) {
        let msg = `Couldn't add to job (HTTP ${r.status})`;
        try {
          const body = await r.json();
          msg = (body.message as string) || (body.error as string) || msg;
        } catch {
          // fall through
        }
        setAddError(msg);
        return;
      }
      const body = (await r.json()) as {
        data: { application_id: string; job_id: string; candidate_id: string };
      };
      // Jump straight to the application detail — that's the new
      // canonical home for this candidate now that they're a real
      // applicant.
      router.push(`/ats/employer/applicants/${body.data.application_id}`);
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
    <div className="space-y-5 max-w-3xl">
      <div>
        <Link
          href="/ats/employer/talent-pool"
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to talent pool
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4">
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
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  {data.name || "(no name)"}
                </h1>
                {data.headline && (
                  <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    {data.headline}
                  </div>
                )}
                <div className="mt-1 text-xs text-slate-500">
                  Imported {new Date(data.inserted_at).toLocaleString("en-IN")}
                </div>
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0">
                {data.resume_url && (
                  <a
                    href={data.resume_url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    📎 Open resume
                  </a>
                )}
                <div className="flex items-center gap-2">
                  <button
                    onClick={openEdit}
                    className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    ✏️ Edit
                  </button>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-rose-950/20 px-3 py-1.5 text-xs text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                  >
                    🗑 Delete
                  </button>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone" value={data.phone} mono />
              <Field label="Email" value={data.email} mono />
              <Field label="Latest education" value={data.college} span2 />
            </div>
          </>
        )}

        {/* Add-to-job panel — visible only when there's at least one
            published job at this employer. Lets the employer push this
            sourced candidate into a real hiring pipeline in one click.
            After success we jump to the application detail page so the
            employer can immediately review/move the status. */}
        <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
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
                <option value="__create_new__">➕ Create new job…</option>
              </select>
              {jobs.length > 0 && (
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
          <p className="mt-2 text-[11px] text-slate-500">
            Adding moves the candidate from the talent pool to the job&apos;s
            pipeline. They&apos;ll start with status &quot;applied&quot; and
            appear on the Applicants list + Dashboard counts.
          </p>
        </div>

        {/* placeholder removed */}
        {data.applications.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Existing applications ({data.applications.length})
            </div>
            <ul className="space-y-1 text-sm">
              {data.applications.map((a) => (
                <li key={a.id} className="text-slate-700 dark:text-slate-300">
                  <Link
                    href={`/ats/employer/applicants/${a.id}`}
                    className="text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    {a.id.slice(0, 8)}…
                  </Link>{" "}
                  · {a.status}
                </li>
              ))}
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
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div
        className={`mt-1 text-sm ${
          value ? "text-slate-900 dark:text-slate-100" : "italic text-slate-400"
        } ${mono ? "font-mono" : ""}`}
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
