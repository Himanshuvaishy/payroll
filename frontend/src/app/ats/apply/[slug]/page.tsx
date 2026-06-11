"use client";

// Public job application — NO sign-in, NO OTP, NO candidate role.
// Himanshu 2026-06-11: anyone with the shared link fills name + phone
// + email, uploads a resume, and lands straight on the employer's
// Applicants/Pipeline as "applied".
//
// (Replaced the older 3-step OTP flow — that one 403'd for users whose
// account held only the employer role, and the OTP step lost real
// kitchen candidates. Old flow in git history if ever needed.)

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Job = {
  id: string;
  title: string;
  slug: string;
  role_type?: string | null;
  location_text?: string | null;
  company?: { id: number; name: string } | null;
};

export default function ApplyPage() {
  const params = useParams<{ slug: string }>();

  const [job, setJob] = useState<Job | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [coverLetter, setCoverLetter] = useState("");
  const [resume, setResume] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Resume autofill: picking a file immediately sends it through the
  // same AI extraction the employer import uses; name/phone/email
  // fill in IF the candidate hasn't typed them already. Non-blocking —
  // they can keep typing or even submit while it runs.
  const [extracting, setExtracting] = useState(false);
  const [autofilled, setAutofilled] = useState(false);

  useEffect(() => {
    if (!params?.slug) return;
    api<{ data: Job }>(`/ats/jobs/${params.slug}`, { auth: false })
      .then((r) => setJob(r.data))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setJobError(err?.body?.error || err?.message || "Could not load this job");
      });

    // Funnel counter — fire-and-forget.
    api(`/ats/jobs/${params.slug}/apply-started`, { method: "POST", auth: false }).catch(
      () => undefined
    );
  }, [params?.slug]);

  function validPhone(p: string) {
    const digits = p.replace(/\D/g, "");
    const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    return ten.length === 10 && /^[6-9]/.test(ten);
  }

  async function onResumePicked(f: File | null) {
    setResume(f);
    setAutofilled(false);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return; // submit() shows the size error

    setExtracting(true);
    try {
      const fd = new FormData();
      fd.append("resume", f);
      const r = await api<{
        data: { name?: string | null; phone?: string | null; email?: string | null };
      }>("/ats/resume-extract", { method: "POST", body: fd, auth: false });

      const d = r.data || {};
      // Fill only fields the candidate hasn't typed yet — their input
      // always wins over the extraction.
      if (d.name) setName((prev) => (prev.trim() ? prev : (d.name as string)));
      if (d.phone) setPhone((prev) => (prev.trim() ? prev : (d.phone as string)));
      if (d.email) setEmail((prev) => (prev.trim() ? prev : (d.email as string)));
      if (d.name || d.phone || d.email) setAutofilled(true);
    } catch {
      // Soft-fail: candidate just fills the form manually.
    } finally {
      setExtracting(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!name.trim()) return setError("Please enter your name.");
    if (!validPhone(phone)) return setError("Please enter a valid 10-digit mobile number.");
    if (!resume) return setError("Please upload your resume (PDF or Word file).");
    if (resume.size > 5 * 1024 * 1024) return setError("Resume must be 5 MB or smaller.");

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("name", name.trim());
      fd.append("phone", phone.trim());
      if (email.trim()) fd.append("email", email.trim());
      if (coverLetter.trim()) fd.append("cover_letter", coverLetter.trim());
      fd.append("resume", resume);

      await api(`/ats/jobs/${params.slug}/apply-public`, {
        method: "POST",
        body: fd,
        auth: false,
      });
      setDone(true);
    } catch (err: unknown) {
      const ex = err as { body?: { error?: string; message?: string }; message?: string };
      if (ex?.body?.error === "already_applied") {
        setError(
          "You already have an active application for this job — the team will contact you."
        );
      } else if (ex?.body?.error === "invalid_phone") {
        setError("Please enter a valid 10-digit mobile number.");
      } else {
        setError(ex?.body?.message || ex?.message || "Could not submit — please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (jobError) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10">
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
          {jobError}.{" "}
          <Link href="/ats/jobs" className="underline">
            Browse all jobs
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 space-y-4">
      <Link
        href={job ? `/ats/jobs/${job.slug}` : "/ats/jobs"}
        className="inline-block text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← Back to job details
      </Link>

      {/* Job header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Applying for
        </div>
        <h1 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
          {job?.title || "…"}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {job?.company?.name}
          {job?.location_text ? ` · ${job.location_text}` : ""}
        </p>
      </div>

      {done ? (
        // ── Success ──
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 p-6 text-center space-y-2">
          <div className="text-3xl">✅</div>
          <h2 className="text-lg font-bold text-emerald-900 dark:text-emerald-200">
            Application submitted!
          </h2>
          <p className="text-sm text-emerald-800 dark:text-emerald-300">
            {job?.company?.name || "The team"} has received your application for{" "}
            <strong>{job?.title}</strong>. They&apos;ll reach out to you on WhatsApp
            or by phone.
          </p>
          <Link
            href="/ats/jobs"
            className="inline-block pt-1 text-sm text-emerald-700 dark:text-emerald-300 underline"
          >
            Browse more jobs
          </Link>
        </div>
      ) : (
        // ── The one and only form ──
        <form
          onSubmit={submit}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Upload your resume — we&apos;ll fill in your details automatically. No
            account needed.
          </p>

          {/* Resume FIRST — picking it triggers the AI autofill below. */}
          <div>
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Resume <span className="text-rose-500">*</span>{" "}
              <span className="font-normal text-slate-400">(PDF or Word, max 5 MB)</span>
            </span>
            <label
              className={`mt-1 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm transition ${
                resume
                  ? "border-emerald-300 bg-emerald-50/60 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "border-indigo-300 bg-indigo-50/40 text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-indigo-950/30 dark:text-indigo-300"
              }`}
            >
              <span aria-hidden>{resume ? "✓" : "📄"}</span>
              <span className="truncate">
                {resume ? `${resume.name} — change?` : "Upload your resume"}
              </span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => void onResumePicked(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
            {extracting && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400">
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" />
                Reading your resume to fill the form… you can keep typing.
              </p>
            )}
            {!extracting && autofilled && (
              <p className="mt-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                ✨ Details filled from your resume — please check them before
                submitting.
              </p>
            )}
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Full name <span className="text-rose-500">*</span>
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ravi Kumar"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Mobile number <span className="text-rose-500">*</span>
              </span>
              <input
                type="tel"
                inputMode="numeric"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="98765 43210"
                required
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Email <span className="text-slate-400">(optional)</span>
              </span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Short note <span className="text-slate-400">(optional)</span>
            </span>
            <textarea
              rows={3}
              value={coverLetter}
              onChange={(e) => setCoverLetter(e.target.value)}
              placeholder="Why are you a good fit?"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          {error && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {submitting ? "Submitting…" : "Submit application"}
          </button>
        </form>
      )}
    </div>
  );
}
