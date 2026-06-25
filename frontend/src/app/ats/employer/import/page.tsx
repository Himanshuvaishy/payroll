"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, ApiError, getAtsToken } from "@/lib/api";

// PDFs preview natively in a new tab; .docx / .doc download by default
// because the MIME type has no inline support in Chrome. Wrap those in
// the Microsoft Office Online viewer so the recruiter can read the
// resume in-browser instead of being forced to download every file.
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

// Per-file row state. We keep a small machine so the UI can show
// progress + outcome distinctly:
//   pending   → file picked, not yet sent
//   uploading → POST in flight
//   ok        → server returned a candidate row, show extracted fields
//   error     → server returned a 4xx/5xx, show the error message
type SheetRow = {
  row: number;
  id?: string;
  name: string | null;
  phone: string | null;
  email?: string | null;
  outcome: "added" | "merged" | "skipped" | "failed";
  reason?: string;
  // True when the row was also added to the chosen job's pipeline.
  added_to_job?: boolean;
};

// Result of adding an imported candidate to the chosen job's pipeline.
// null when "Talent pool only" was selected.
type ImportApplication = {
  job_title?: string;
  already?: boolean;
  error?: boolean;
} | null;

type SheetSummary = {
  total: number;
  added: number;
  merged: number;
  skipped: number;
  failed: number;
};

type FileState =
  | { kind: "pending"; file: File }
  | { kind: "uploading"; file: File }
  | {
      kind: "ok";
      file: File;
      candidate: {
        id: string;
        name: string | null;
        // Phone is null when the resume had no parseable mobile —
        // the backend synthesized a placeholder so the User row
        // exists, but we surface nil to the UI to prompt HR for a
        // real number. `phone_synthesized` flag carries that signal.
        phone: string | null;
        email: string | null;
        college: string | null;
        resume_url: string | null;
      };
      existing: boolean;
      phone_synthesized: boolean;
      application: ImportApplication;
    }
  | {
      // Spreadsheet uploads return a SUMMARY + per-row breakdown
      // (XLSX / CSV / ODS — one candidate per data row, not per file).
      kind: "sheet";
      file: File;
      summary: SheetSummary;
      candidates: SheetRow[];
      jobTitle: string | null;
    }
  | { kind: "error"; file: File; error: string; code?: string };

/**
 * Bulk resume import. Drop PDFs/DOCXs from WhatsApp into the dropzone,
 * each one POSTs to /api/ats/employer/applicants/import-resume which
 * auto-extracts Name + Phone + Email + College and creates a candidate
 * profile with the resume attached.
 *
 * Limits per /api/lib/thn/uploads.ex: PDF/DOCX only, ≤ 5 MB each.
 *
 * No application row is created — sourced candidates sit in the
 * /ats/employer/applicants/database "talent pool" until Divya adds
 * them to a job's pipeline.
 */
export default function ImportResumesPage() {
  const [files, setFiles] = useState<FileState[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Optional role to import INTO. "" = talent pool only (default,
  // original behaviour); "other" = the catch-all bucket; otherwise a
  // job id. When set, each imported candidate is added to that job's
  // pipeline immediately. Himanshu 2026-06-13.
  const [jobs, setJobs] = useState<{ id: string; title: string; status: string }[]>([]);
  const [jobId, setJobId] = useState("");

  useEffect(() => {
    api<{ data: { id: string; title: string; status: string }[] }>(`/ats/employer/jobs`)
      .then((r) =>
        setJobs(
          (r.data || []).filter(
            (j) => j.status !== "closed" && j.title !== "Other (Decide later)"
          )
        )
      )
      .catch(() => setJobs([]));
  }, []);

  const selectedJobLabel =
    jobId === ""
      ? "Talent pool only"
      : jobId === "other"
        ? "Other (Decide later)"
        : jobs.find((j) => j.id === jobId)?.title || "the selected role";

  function addFiles(picked: FileList | null) {
    if (!picked || picked.length === 0) return;
    const fresh: FileState[] = Array.from(picked).map((f) => ({
      kind: "pending",
      file: f,
    }));
    setFiles((prev) => [...prev, ...fresh]);
  }

  // How many resume extractions run at once. Each import is a ~10s AI
  // call, so the old strictly-sequential loop made a drop of N resumes
  // take N×10s (Om: "10 sec for each"). Running a few in parallel cuts a
  // 12-file drop from ~2 min to ~30s. Capped (not unbounded Promise.all)
  // so we don't fire 20 simultaneous calls at the shared Anthropic key
  // and trip rate-limit backoff — which would end up SLOWER. 4 is the
  // sweet spot for HR's typical <20-file drops. Per Om 2026-06-17.
  const IMPORT_CONCURRENCY = 4;

  async function uploadAll() {
    // Snapshot the pending files + their indices up front. uploadOne
    // updates state by index via functional setState, so concurrent
    // workers never collide. Indices are stable (we don't reorder the
    // list mid-upload), and per-file status still streams in live.
    const pending = files
      .map((state, index) => ({ state, index }))
      .filter(({ state }) => state.kind === "pending");

    let cursor = 0;
    // Each worker pulls the next pending file until the queue drains.
    // cursor read+increment is synchronous (no await between), so no
    // two workers ever grab the same index.
    const worker = async () => {
      while (cursor < pending.length) {
        const { state, index } = pending[cursor++];
        await uploadOne(index, state.file);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(IMPORT_CONCURRENCY, pending.length) }, worker),
    );
  }

  async function uploadOne(index: number, file: File) {
    setFiles((prev) =>
      prev.map((f, i) => (i === index ? { kind: "uploading", file } : f))
    );

    try {
      const fd = new FormData();
      fd.append("file", file);
      // Selected role (if any) → backend creates the application so the
      // candidate lands on that job's pipeline, not just the pool.
      if (jobId) fd.append("job_id", jobId);

      // Direct fetch — the ATS api helper expects JSON; here we need
      // multipart. Mirror the auth pattern (Bearer ats_token) by hand.
      const base =
        process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
        "/api/ats";
      const res = await fetch(`${base}/employer/applicants/import-resume`, {
        method: "POST",
        headers: { authorization: `Bearer ${getAtsToken() || ""}` },
        body: fd,
      });

      if (!res.ok) {
        let msg = `Server returned ${res.status}`;
        let code: string | undefined;
        try {
          const body = await res.json();
          msg = (body.message as string) || (body.error as string) || msg;
          code = body.error as string;
        } catch {
          // body wasn't JSON; keep the generic msg
        }
        setFiles((prev) =>
          prev.map((f, i) =>
            i === index ? { kind: "error", file, error: msg, code } : f
          )
        );
        return;
      }

      const body = (await res.json()) as
        | {
            kind?: undefined;
            candidate: {
              id: string;
              name: string | null;
              phone: string | null;
              email: string | null;
              college: string | null;
              resume_url: string | null;
            };
            existing: boolean;
            phone_synthesized?: boolean;
            application?: ImportApplication;
          }
        | {
            kind: "spreadsheet";
            summary: SheetSummary;
            candidates: SheetRow[];
            job_title?: string | null;
          };

      if (body.kind === "spreadsheet") {
        setFiles((prev) =>
          prev.map((f, i) =>
            i === index
              ? {
                  kind: "sheet",
                  file,
                  summary: body.summary,
                  candidates: body.candidates,
                  jobTitle: body.job_title ?? null,
                }
              : f
          )
        );
      } else {
        setFiles((prev) =>
          prev.map((f, i) =>
            i === index
              ? {
                  kind: "ok",
                  file,
                  candidate: body.candidate,
                  existing: body.existing,
                  phone_synthesized: !!body.phone_synthesized,
                  application: body.application ?? null,
                }
              : f
          )
        );
      }
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (e as Error).message;
      setFiles((prev) =>
        prev.map((f, i) =>
          i === index
            ? { kind: "error", file, error: msg || "Upload failed" }
            : f
        )
      );
    }
  }

  function removeRow(i: number) {
    setFiles((prev) => prev.filter((_, idx) => idx !== i));
  }

  function clearDone() {
    // "Done" = anything that completed (ok / sheet / error). We keep
    // only rows still pending or in-flight so the user can resubmit
    // failed ones after editing the source files.
    setFiles((prev) => prev.filter((f) => f.kind === "pending" || f.kind === "uploading"));
  }

  const pendingCount = files.filter((f) => f.kind === "pending").length;
  // "ok" → single resume added · "sheet" → bulk sheet imported. Both
  // are successful outcomes from the user's perspective, so the
  // success counter folds them together.
  const okCount = files.filter(
    (f) => f.kind === "ok" || f.kind === "sheet"
  ).length;
  const errorCount = files.filter((f) => f.kind === "error").length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Import resumes
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Drop resumes (PDF / DOCX) or a candidate list (Google Sheet, XLSX, or CSV) here.
          We&apos;ll auto-extract <span className="font-medium">name, phone, email,
          latest college</span> and add each candidate to your talent pool. Resume files
          stay attached to the profile; sheet rows create the candidate without a resume.
        </p>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-500">
          Pick a role below and imported candidates land straight on that job&apos;s{" "}
          <Link
            href="/ats/employer/pipeline"
            className="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Pipeline
          </Link>
          ; leave it on &ldquo;Talent pool only&rdquo; and they just go to the pool
          until you assign them later. No resume on hand? Use{" "}
          <a href="#manual-add" className="text-indigo-600 dark:text-indigo-400 hover:underline">
            Add candidate manually
          </a>{" "}
          below.
        </p>
      </div>

      {/* Role picker — choose which job these imported files belong to.
          When a role is selected, every imported candidate is added to
          that job's Pipeline immediately. Default "Talent pool only"
          keeps the original behaviour. Himanshu 2026-06-13. */}
      <div className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/20 p-4">
        <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">
          📋 Import these candidates into which role?
        </label>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Pick a job and every file you import below lands straight on that
          job&apos;s Pipeline as <span className="font-medium">Applied</span>. Leave
          it on &ldquo;Talent pool only&rdquo; to just save profiles.
        </p>
        <select
          value={jobId}
          onChange={(e) => setJobId(e.target.value)}
          className="mt-2 w-full sm:w-96 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        >
          <option value="">Talent pool only (decide role later)</option>
          <option value="other">Other (Decide later) — shows on Pipeline</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
        {jobId && (
          <p className="mt-2 text-xs font-medium text-indigo-700 dark:text-indigo-300">
            ⮕ Importing into: {selectedJobLabel}
          </p>
        )}
      </div>

      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 transition ${
          dragging
            ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950/30"
            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/40"
        }`}
      >
        <span className="text-4xl">📂</span>
        <div className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
          Drag resumes or a candidate sheet here
        </div>
        <div className="mt-1 text-xs text-slate-500">or</div>
        <button
          onClick={() => inputRef.current?.click()}
          className="mt-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-2 text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
        >
          Pick files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.xlsx,.xls,.ods,.csv"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            // Reset so picking the same file twice still fires onChange.
            if (inputRef.current) inputRef.current.value = "";
          }}
        />
        <p className="mt-3 text-[11px] text-slate-500">
          PDF · DOCX · XLSX · CSV · ODS — max 5 MB each
        </p>
      </div>

      {/* Manual entry — no resume file. Walk-ins / WhatsApp-text
          candidates get typed in here; picking a job creates the
          Application immediately so they show on Pipeline instead of
          parking in the talent pool. Himanshu 2026-06-12. */}
      <ManualAddCard />

      {/* Action bar */}
      {files.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3">
          <div className="text-xs text-slate-600 dark:text-slate-400">
            {files.length} file(s) ·{" "}
            <span className="text-emerald-700 dark:text-emerald-400">{okCount} added</span>{" "}
            ·{" "}
            <span className="text-rose-700 dark:text-rose-400">{errorCount} failed</span>{" "}
            · {pendingCount} pending
          </div>
          <div className="flex gap-2">
            {pendingCount > 0 && (
              <button
                onClick={uploadAll}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
              >
                Upload {pendingCount} file{pendingCount === 1 ? "" : "s"}
              </button>
            )}
            {(okCount > 0 || errorCount > 0) && (
              <button
                onClick={clearDone}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Clear done
              </button>
            )}
          </div>
        </div>
      )}

      {/* Per-file rows */}
      <ul className="space-y-2">
        {files.map((f, i) => (
          <li
            key={i}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-base">📄</span>
                  <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {f.file.name}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {(f.file.size / 1024).toFixed(1)} KB
                  </span>
                </div>

                {f.kind === "uploading" && (
                  <div className="mt-2 text-xs text-indigo-600 dark:text-indigo-400">
                    Uploading + extracting…
                  </div>
                )}

                {f.kind === "ok" && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <Field label="Name" value={f.candidate.name} />
                    <Field label="Phone" value={f.candidate.phone} />
                    <Field label="Email" value={f.candidate.email} />
                    <Field label="College" value={f.candidate.college} />
                    {f.candidate.resume_url && (
                      <a
                        href={viewableResumeUrl(f.candidate.resume_url)}
                        target="_blank"
                        rel="noreferrer"
                        className="col-span-full text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        📎 View attached resume
                      </a>
                    )}
                    {f.phone_synthesized && (
                      <div className="col-span-full rounded-md bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                        ⚠ No phone number in this resume. The candidate was added
                        with a placeholder — open their profile to fill in the real
                        number when you have it.
                      </div>
                    )}
                    {f.existing && (
                      <div className="col-span-full text-[11px] text-amber-700 dark:text-amber-400">
                        Phone matched an existing candidate — resume + missing fields were
                        merged onto that profile.
                      </div>
                    )}
                    {f.application && (
                      <div className="col-span-full text-[11px] font-medium">
                        {f.application.already ? (
                          <span className="text-amber-700 dark:text-amber-400">
                            Already on {f.application.job_title}&apos;s pipeline — not duplicated.
                          </span>
                        ) : f.application.error ? (
                          <span className="text-rose-700 dark:text-rose-400">
                            Saved, but couldn&apos;t add to {f.application.job_title} — add from Pipeline.
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            ✓ Added to {f.application.job_title}&apos;s pipeline (Applied).
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {f.kind === "error" && (
                  <div className="mt-2 rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {f.error}
                    {f.code === "missing_phone" && (
                      <div className="mt-1 text-rose-700/80 dark:text-rose-400/70">
                        Tip: edit the resume to include the candidate&apos;s mobile number,
                        or add them manually from the Applicants page.
                      </div>
                    )}
                  </div>
                )}

                {f.kind === "sheet" && (
                  <div className="mt-3 space-y-3">
                    {/* Summary tiles — show the four outcome buckets so
                        HR sees at a glance what landed in the pool vs.
                        what merged onto existing rows / was skipped. */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <SheetStat label="Added" value={f.summary.added} tone="emerald" />
                      <SheetStat label="Merged" value={f.summary.merged} tone="indigo" />
                      <SheetStat label="Skipped" value={f.summary.skipped} tone="amber" />
                      <SheetStat label="Failed" value={f.summary.failed} tone="rose" />
                    </div>

                    {f.jobTitle && (
                      <div className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                        ✓ Imported candidates added to {f.jobTitle}&apos;s pipeline (Applied).
                      </div>
                    )}

                    {/* Per-row breakdown (collapsible if many rows) so
                        HR can audit exactly what happened to each row. */}
                    {f.candidates.length > 0 && (
                      <details className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40">
                        <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100/60 dark:hover:bg-slate-800/60">
                          Show all {f.candidates.length} rows
                        </summary>
                        <ul className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
                          {f.candidates.map((c) => (
                            <li
                              key={`${c.row}-${c.phone || c.name || c.row}`}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="text-slate-500 dark:text-slate-500 mr-2">
                                  Row {c.row}
                                </span>
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {c.name || "—"}
                                </span>
                                {c.phone && (
                                  <span className="ml-2 text-slate-500 dark:text-slate-500">
                                    {c.phone}
                                  </span>
                                )}
                                {c.reason && (
                                  <div className="mt-0.5 text-[11px] text-rose-700/80 dark:text-rose-400/70">
                                    {c.reason}
                                  </div>
                                )}
                              </div>
                              <SheetOutcomePill outcome={c.outcome} />
                              {c.id && c.outcome !== "skipped" && c.outcome !== "failed" && (
                                <Link
                                  href={`/ats/employer/talent-pool/${c.id}`}
                                  className="shrink-0 text-indigo-600 dark:text-indigo-400 hover:underline"
                                >
                                  Open →
                                </Link>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                )}
              </div>

              <div className="shrink-0">
                {f.kind === "pending" && (
                  <button
                    onClick={() => removeRow(i)}
                    className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  >
                    Remove
                  </button>
                )}
                {f.kind === "ok" && (
                  <Link
                    href={`/ats/employer/talent-pool/${f.candidate.id}`}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Open profile →
                  </Link>
                )}
                {f.kind === "sheet" && (
                  <Link
                    href="/ats/employer/talent-pool"
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    View talent pool →
                  </Link>
                )}
                {f.kind === "error" && (
                  <button
                    onClick={() => uploadOne(i, f.file)}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Retry
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Manual no-resume entry. POSTs to /ats/employer/applicants/manual —
// same find-or-create-by-phone the file imports use, plus an optional
// job target ("other" = the Other (Decide later) bucket) that creates
// the Application row so the candidate lands straight on Pipeline.
function ManualAddCard() {
  type JobOpt = { id: string; title: string; status: string };
  type ManualResult = {
    candidate: { id: string; name: string | null };
    existing: boolean;
    application: { id: string; job_id: string; job_title: string } | null;
  };

  const [jobs, setJobs] = useState<JobOpt[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [college, setCollege] = useState("");
  const [jobId, setJobId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<ManualResult | null>(null);

  useEffect(() => {
    api<{ data: JobOpt[] }>(`/ats/employer/jobs`)
      .then((r) =>
        // The auto-managed Other bucket is a draft job — it gets its
        // own fixed option below, so keep it out of the real-job list.
        setJobs(
          (r.data || []).filter(
            (j) => j.status !== "closed" && j.title !== "Other (Decide later)"
          )
        )
      )
      .catch(() => setJobs([]));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setDone(null);
    if (!name.trim()) {
      setErr("Name is required.");
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ data: ManualResult }>(`/ats/employer/applicants/manual`, {
        method: "POST",
        body: { name, phone, email, college, job_id: jobId },
      });
      setDone(r.data);
      setName("");
      setPhone("");
      setEmail("");
      setCollege("");
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (e as Error).message;
      setErr(msg || "Could not add candidate");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      id="manual-add"
      className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5"
    >
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        ✍️ Add candidate manually (no resume)
      </h2>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        For walk-ins or candidates who sent details over WhatsApp without a file.
        Pick a job and they appear on the Pipeline immediately; leave it on
        &ldquo;Talent pool only&rdquo; to just save the profile.
      </p>

      <form onSubmit={submit} className="mt-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Name <span className="text-rose-600 dark:text-rose-400">*</span>
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rajat Kumar"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Phone <span className="text-slate-400 dark:text-slate-500 font-normal">(optional)</span>
            </span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile"
              inputMode="tel"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">Email</span>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              placeholder="optional"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-600 dark:text-slate-400">College</span>
            <input
              value={college}
              onChange={(e) => setCollege(e.target.value)}
              placeholder="optional"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
        </div>

        <label className="block">
          <span className="text-xs text-slate-600 dark:text-slate-400">Add to job</span>
          <select
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none sm:w-80"
          >
            <option value="">Talent pool only (decide job later)</option>
            <option value="other">Other (Decide later) — shows on Pipeline</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>
        </label>

        {err && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}

        {done && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
            {done.application ? (
              <>
                ✓ {done.candidate.name || "Candidate"} added to{" "}
                <span className="font-semibold">{done.application.job_title}</span>
                {done.existing ? " (matched an existing profile)" : ""}.{" "}
                <Link
                  href="/ats/employer/pipeline"
                  className="font-semibold underline hover:text-emerald-900 dark:hover:text-emerald-200"
                >
                  View on Pipeline →
                </Link>
              </>
            ) : (
              <>
                ✓ {done.candidate.name || "Candidate"} saved to the talent pool
                {done.existing ? " (matched an existing profile)" : ""}.{" "}
                <Link
                  href={`/ats/employer/talent-pool/${done.candidate.id}`}
                  className="font-semibold underline hover:text-emerald-900 dark:hover:text-emerald-200"
                >
                  Open profile →
                </Link>
              </>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Adding…" : "Add candidate"}
        </button>
      </form>
    </section>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-500">
        {label}
      </div>
      <div
        className={`text-sm ${
          value ? "text-slate-900 dark:text-slate-100" : "italic text-slate-400 dark:text-slate-500"
        }`}
      >
        {value || "—"}
      </div>
    </div>
  );
}

// Compact stat tile for the spreadsheet summary row (added / merged /
// skipped / failed counts). Color-coded so the row scans at a glance.
function SheetStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "indigo" | "amber" | "rose";
}) {
  const palette: Record<string, string> = {
    emerald:
      "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300",
    indigo:
      "border-indigo-200 dark:border-indigo-900/60 bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300",
    amber:
      "border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300",
    rose:
      "border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300",
  };
  return (
    <div className={`rounded-lg border px-3 py-2 ${palette[tone]}`}>
      <div className="text-lg font-bold tabular-nums">{value}</div>
      <div className="text-[10px] uppercase tracking-wider">{label}</div>
    </div>
  );
}

// Pill on every per-row line in the breakdown — "added" / "merged" /
// "skipped" / "failed" — matching the SheetStat color tones.
function SheetOutcomePill({
  outcome,
}: {
  outcome: "added" | "merged" | "skipped" | "failed";
}) {
  const map: Record<string, string> = {
    added:
      "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300",
    merged:
      "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-300",
    skipped:
      "bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300",
    failed: "bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300",
  };
  return (
    <span
      className={`shrink-0 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${map[outcome]}`}
    >
      {outcome}
    </span>
  );
}
