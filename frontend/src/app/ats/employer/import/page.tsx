"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ApiError, getAtsToken } from "@/lib/api";

// Per-file row state. We keep a small machine so the UI can show
// progress + outcome distinctly:
//   pending   → file picked, not yet sent
//   uploading → POST in flight
//   ok        → server returned a candidate row, show extracted fields
//   error     → server returned a 4xx/5xx, show the error message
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

  function addFiles(picked: FileList | null) {
    if (!picked || picked.length === 0) return;
    const fresh: FileState[] = Array.from(picked).map((f) => ({
      kind: "pending",
      file: f,
    }));
    setFiles((prev) => [...prev, ...fresh]);
  }

  async function uploadAll() {
    // Iterate sequentially so a slow PDF doesn't starve the others +
    // so the user sees per-file feedback in order. Parallel could be
    // faster but the rate-limit on the import endpoint isn't worth
    // optimising for; HR drops are usually < 20 files at a time.
    for (let i = 0; i < files.length; i++) {
      const state = files[i];
      if (state.kind !== "pending") continue;
      await uploadOne(i, state.file);
    }
  }

  async function uploadOne(index: number, file: File) {
    setFiles((prev) =>
      prev.map((f, i) => (i === index ? { kind: "uploading", file } : f))
    );

    try {
      const fd = new FormData();
      fd.append("file", file);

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

      const body = (await res.json()) as {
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
      };

      setFiles((prev) =>
        prev.map((f, i) =>
          i === index
            ? {
                kind: "ok",
                file,
                candidate: body.candidate,
                existing: body.existing,
                phone_synthesized: !!body.phone_synthesized,
              }
            : f
        )
      );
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
    setFiles((prev) => prev.filter((f) => f.kind === "pending" || f.kind === "uploading"));
  }

  const pendingCount = files.filter((f) => f.kind === "pending").length;
  const okCount = files.filter((f) => f.kind === "ok").length;
  const errorCount = files.filter((f) => f.kind === "error").length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Import resumes
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Drop PDFs or DOCX files received over WhatsApp / email. We&apos;ll auto-extract{" "}
          <span className="font-medium">name, phone, email, latest college</span> and add
          the candidate to your talent pool. The resume file stays attached to their
          profile so you can pull them into a job&apos;s pipeline later.
        </p>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-500">
          No application is created at import — candidates only become applicants once
          you add them to a job from the{" "}
          <Link
            href="/ats/employer/applicants"
            className="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Applicants
          </Link>{" "}
          page.
        </p>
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
          Drag PDFs or DOCX files here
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
          accept=".pdf,.docx"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            // Reset so picking the same file twice still fires onChange.
            if (inputRef.current) inputRef.current.value = "";
          }}
        />
        <p className="mt-3 text-[11px] text-slate-500">
          PDF or DOCX · max 5 MB each
        </p>
      </div>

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
                        href={f.candidate.resume_url}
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
