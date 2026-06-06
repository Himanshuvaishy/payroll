"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, clearAtsToken, getAtsToken, setAtsToken } from "@/lib/api";

type Job = {
  id: string;
  title: string;
  slug: string;
  role_type?: string | null;
  location_text?: string | null;
  company?: { id: number; name: string } | null;
};

type AuthUser = {
  id: string;
  name: string | null;
  phone: string;
  roles: string[];
  active_role: string | null;
};

type AuthMeResponse = { user: AuthUser };
type OtpVerifyResponse = { token: string; user: AuthUser };

type Step = "loading" | "phone" | "otp" | "blocked" | "cover_letter" | "done";

export default function ApplyPage() {
  const params = useParams<{ slug: string }>();

  const [job, setJob] = useState<Job | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);

  const [step, setStep] = useState<Step>("loading");
  const [me, setMe] = useState<AuthUser | null>(null);

  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  const [coverLetter, setCoverLetter] = useState("");
  const [submittedAppId, setSubmittedAppId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 1. Load the job + decide which step we start on based on the
  //    existing token state.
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

    const token = getAtsToken();
    if (!token) {
      setStep("phone");
      return;
    }
    // Have a token — confirm it's a candidate session before going to step 4.
    api<AuthMeResponse>("/ats/auth/me")
      .then((r) => {
        setMe(r.user);
        if (r.user?.active_role === "candidate") {
          setStep("cover_letter");
        } else {
          setStep("blocked");
        }
      })
      .catch(() => {
        // Token is stale / invalid — drop it and start from scratch.
        clearAtsToken();
        setStep("phone");
      });
  }, [params?.slug]);

  async function sendOtp() {
    if (!phone.trim()) {
      setError("Please enter your phone number");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api("/ats/auth/otp/send", {
        method: "POST",
        body: { phone: phone.trim() },
        auth: false,
      });
      setStep("otp");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Could not send OTP");
    } finally {
      setSubmitting(false);
    }
  }

  async function verifyOtp() {
    if (!code.trim()) {
      setError("Enter the 6-digit code we texted you");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const r = await api<OtpVerifyResponse>("/ats/auth/otp/verify", {
        method: "POST",
        body: {
          phone: phone.trim(),
          code: code.trim(),
          role: "candidate",
          name: name.trim() || undefined,
        },
        auth: false,
      });
      setAtsToken(r.token);
      setMe(r.user);
      if (r.user.active_role === "candidate") {
        setStep("cover_letter");
      } else {
        setStep("blocked");
      }
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Invalid code");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitApplication() {
    if (!job) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await api<{ data: { id: string } }>("/ats/candidate/applications", {
        method: "POST",
        body: {
          job_id: job.id,
          cover_letter: coverLetter.trim() || null,
        },
      });
      setSubmittedAppId(r.data.id);
      setStep("done");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      const msg = err?.body?.error || err?.message || "Could not submit your application";
      // The backend uses a unique index on (candidate_user_id, job_id) so
      // a re-apply throws a validation error. Surface a friendlier line.
      if (msg.toLowerCase().includes("already") || msg.toLowerCase().includes("unique")) {
        setError("You've already applied to this role. Check 'My applications' for the status.");
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function signOutAts() {
    clearAtsToken();
    if (typeof window !== "undefined") window.location.reload();
  }

  if (jobError) {
    return (
      <div className="space-y-4">
        <Link href="/ats/jobs" className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline">
          ← Back to all jobs
        </Link>
        <ErrorBanner>{jobError}</ErrorBanner>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <Link
        href={`/ats/jobs/${params?.slug || ""}`}
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← Back to job details
      </Link>

      {job && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Applying for
          </div>
          <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
            {job.title}
          </div>
          {job.company?.name && (
            <div className="text-sm text-slate-600 dark:text-slate-400">{job.company.name}</div>
          )}
        </div>
      )}

      {step === "loading" && <div className="text-sm text-slate-500">Loading…</div>}

      {step === "phone" && (
        <Card>
          <Heading step={1}>Tell us how to reach you</Heading>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            We'll text you a 6-digit code to confirm your number.
          </p>
          <div className="mt-4 space-y-3">
            <FieldInput
              label="Phone number"
              value={phone}
              onChange={setPhone}
              type="tel"
              placeholder="98765 43210"
              autoFocus
            />
            {error && <ErrorBanner>{error}</ErrorBanner>}
            <button
              onClick={sendOtp}
              disabled={submitting}
              className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition disabled:opacity-50"
            >
              {submitting ? "Sending…" : "Send code"}
            </button>
          </div>
        </Card>
      )}

      {step === "otp" && (
        <Card>
          <Heading step={2}>Enter the code</Heading>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            We sent a 6-digit code to <strong>{phone}</strong>.{" "}
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setCode("");
                setError(null);
              }}
              className="text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Wrong number?
            </button>
          </p>
          <div className="mt-4 space-y-3">
            <FieldInput
              label="6-digit code"
              value={code}
              onChange={setCode}
              type="text"
              placeholder="123456"
              autoFocus
            />
            <FieldInput
              label="Your name (if you're new here)"
              value={name}
              onChange={setName}
              type="text"
              placeholder="e.g. Priya Sharma"
            />
            {error && <ErrorBanner>{error}</ErrorBanner>}
            <button
              onClick={verifyOtp}
              disabled={submitting}
              className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition disabled:opacity-50"
            >
              {submitting ? "Verifying…" : "Verify and continue"}
            </button>
          </div>
        </Card>
      )}

      {step === "blocked" && (
        <Card>
          <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-4">
            <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              You're signed in as {me?.active_role || "an employer"}
            </div>
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              Sign out of ATS first to apply as a candidate. Your employer session won't be
              affected — you can sign back in from the Payroll dashboard.
            </p>
            <button
              onClick={signOutAts}
              className="mt-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-sm font-bold transition"
            >
              Sign out of ATS
            </button>
          </div>
        </Card>
      )}

      {step === "cover_letter" && (
        <Card>
          <Heading step={3}>Almost there</Heading>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Signed in as <strong>{me?.name || me?.phone}</strong>. Add a short note (optional)
            and submit.
          </p>
          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cover letter (optional)
              </span>
              <textarea
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                rows={6}
                placeholder="Why are you a good fit? Anything you'd like the team to know?"
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            {error && <ErrorBanner>{error}</ErrorBanner>}
            <button
              onClick={submitApplication}
              disabled={submitting}
              className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition disabled:opacity-50"
            >
              {submitting ? "Submitting…" : "Submit application"}
            </button>
          </div>
        </Card>
      )}

      {step === "done" && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20 p-6 text-center space-y-3">
          <div className="text-5xl">✅</div>
          <div className="text-lg font-bold text-emerald-900 dark:text-emerald-200">
            Application submitted!
          </div>
          <p className="text-sm text-emerald-800 dark:text-emerald-300">
            We'll be in touch as soon as the team reviews it.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/ats/candidate/applications"
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-semibold transition"
            >
              View my applications →
            </Link>
            <Link
              href="/ats/jobs"
              className="rounded-lg border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 px-4 py-2 text-sm font-semibold transition"
            >
              Browse more jobs
            </Link>
          </div>
          {submittedAppId && (
            <div className="text-xs text-emerald-700 dark:text-emerald-400 pt-1">
              Reference: {submittedAppId}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Small UI helpers ────────────────────────────────────────────────

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
      {children}
    </div>
  );
}

function Heading({ step, children }: { step: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-white text-xs font-bold">
        {step}
      </span>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{children}</h2>
    </div>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-200">
      {children}
    </div>
  );
}
