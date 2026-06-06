"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, clearAtsToken, getAtsToken, setAtsToken } from "@/lib/api";

type AuthUser = {
  id: string;
  name: string | null;
  phone: string;
  roles: string[];
  active_role: string | null;
};

type Step = "loading" | "phone" | "otp" | "blocked";

/**
 * Standalone OTP sign-in for candidates. Lives outside the apply flow so
 * a returning candidate can sign back in to view their dashboard without
 * picking a job first. Mirrors the apply page's auth steps 1 + 2.
 */
export default function CandidateSignInPage() {
  const router = useRouter();

  const [step, setStep] = useState<Step>("loading");
  const [me, setMe] = useState<AuthUser | null>(null);

  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getAtsToken();
    if (!token) {
      setStep("phone");
      return;
    }
    api<{ user: AuthUser }>("/ats/auth/me")
      .then((r) => {
        setMe(r.user);
        if (r.user?.active_role === "candidate") {
          router.replace("/ats/candidate/dashboard");
        } else {
          setStep("blocked");
        }
      })
      .catch(() => {
        clearAtsToken();
        setStep("phone");
      });
  }, [router]);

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
      const r = await api<{ token: string; user: AuthUser }>("/ats/auth/otp/verify", {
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
      if (r.user.active_role === "candidate") {
        router.replace("/ats/candidate/dashboard");
      } else {
        setMe(r.user);
        setStep("blocked");
      }
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Invalid code");
    } finally {
      setSubmitting(false);
    }
  }

  function signOutAts() {
    clearAtsToken();
    if (typeof window !== "undefined") window.location.reload();
  }

  return (
    <div className="max-w-md mx-auto space-y-6 py-8">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Welcome back
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Sign in with your phone to track your applications.
        </p>
      </div>

      {step === "loading" && <div className="text-sm text-slate-500 text-center">Loading…</div>}

      {step === "phone" && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-3">
          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Phone number
            </span>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="98765 43210"
              autoFocus
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>
          {error && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}
          <button
            onClick={sendOtp}
            disabled={submitting}
            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition disabled:opacity-50"
          >
            {submitting ? "Sending…" : "Send code"}
          </button>
        </div>
      )}

      {step === "otp" && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">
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
          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              6-digit code
            </span>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              autoFocus
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Your name (if you're new here)
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Priya Sharma"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>
          {error && (
            <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          )}
          <button
            onClick={verifyOtp}
            disabled={submitting}
            className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-bold shadow-sm transition disabled:opacity-50"
          >
            {submitting ? "Verifying…" : "Verify and continue"}
          </button>
        </div>
      )}

      {step === "blocked" && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-4">
          <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            You're signed in as {me?.active_role || "an employer"}
          </div>
          <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
            Sign out of ATS first to sign in as a candidate.
          </p>
          <button
            onClick={signOutAts}
            className="mt-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-sm font-bold transition"
          >
            Sign out of ATS
          </button>
        </div>
      )}

      <div className="text-center text-sm text-slate-500 dark:text-slate-400">
        Looking for jobs?{" "}
        <Link href="/ats/jobs" className="text-indigo-600 dark:text-indigo-400 hover:underline">
          Browse openings →
        </Link>
      </div>
    </div>
  );
}
