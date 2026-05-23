"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, setToken, setCompanySlug, type LoginResponse } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { ThemeToggleButton } from "@/components/theme-toggle";

type Step = "phone" | "code" | "details";

// Strip whitespace / dashes, prepend +91 for bare 10-digit Indian mobiles.
function normalizePhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, "").trim();
  if (cleaned.startsWith("+")) return cleaned;
  if (/^91\d{10}$/.test(cleaned)) return "+" + cleaned;
  if (/^0\d{10}$/.test(cleaned)) return "+91" + cleaned.slice(1);
  if (/^\d{10}$/.test(cleaned)) return "+91" + cleaned;
  return cleaned;
}

export default function RegisterPage() {
  const router = useRouter();
  const { loading, me, refresh } = useAuth();

  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [email, setEmail] = useState("");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  // Already signed in? Send straight to dashboard.
  useEffect(() => {
    if (!loading && me) router.replace("/dashboard");
  }, [loading, me, router]);

  // Cooldown countdown.
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendCode(e?: FormEvent) {
    if (e) e.preventDefault();
    setErr(null);
    setInfo(null);

    const norm = normalizePhone(phone);
    if (norm.replace(/\D/g, "").length < 8) {
      setErr("Enter a valid phone number.");
      return;
    }

    setBusy(true);
    try {
      const res = await api<{ sent: boolean; channels?: string[] }>(
        "/auth/otp/request",
        { method: "POST", body: { phone: norm }, auth: false }
      );
      const ch = (res.channels || []).join(", ") || "your phone";
      setInfo(`Code sent via ${ch}. Check WhatsApp / SMS — it expires in 5 minutes.`);
      setStep("code");
      setCooldown(30);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not send code";
      if (msg.includes("no_delivery_channel")) {
        setErr("We couldn't send the code. Please try again in a minute.");
      } else {
        setErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await api<LoginResponse & { needs_signup?: boolean }>(
        "/auth/otp/verify",
        {
          method: "POST",
          body: { phone: normalizePhone(phone), code },
          auth: false,
        }
      );

      // New phone? Switch to the "details" step.
      if (res.needs_signup) {
        setInfo("Phone verified! Just two more details and you're in.");
        setStep("details");
        return;
      }

      // Existing account — log straight into dashboard.
      setToken(res.token);
      if (res.memberships && res.memberships.length > 1) {
        router.replace("/select-company");
      } else {
        if (res.memberships?.[0]?.company.slug) {
          setCompanySlug(res.memberships[0].company.slug);
        }
        await refresh();
        router.replace("/dashboard");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Verify failed";
      if (msg.includes("invalid")) setErr("That code is incorrect. Try again.");
      else if (msg.includes("expired")) setErr("Code expired. Send a new one.");
      else if (msg.includes("not_found")) setErr("Send the code first.");
      else if (msg.includes("too_many")) setErr("Too many attempts. Send a new code.");
      else setErr(msg);
    } finally {
      setBusy(false);
    }
  }

  async function finishSignup(e: FormEvent) {
    e.preventDefault();
    setErr(null);

    if (!name.trim() || !companyName.trim()) {
      setErr("Both name and company are required.");
      return;
    }

    setBusy(true);
    try {
      // Re-use the same OTP code (still valid until consumed) to create the account.
      const body: Record<string, string> = {
        phone: normalizePhone(phone),
        code,
        name: name.trim(),
        company_name: companyName.trim(),
      };
      if (email.trim()) body.email = email.trim();

      const res = await api<LoginResponse>("/auth/otp/verify", {
        method: "POST",
        body,
        auth: false,
      });

      setToken(res.token);
      if (res.memberships && res.memberships.length > 1) {
        router.replace("/select-company");
      } else {
        if (res.memberships?.[0]?.company.slug) {
          setCompanySlug(res.memberships[0].company.slug);
        }
        await refresh();
        router.replace("/dashboard");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Sign up failed";
      if (msg.includes("expired") || msg.includes("not_found")) {
        setErr("Verification expired. Please request a new code.");
        setStep("phone");
      } else if (msg.includes("already exists") || msg.includes("already been taken")) {
        setErr("A company with this name already exists. Pick a different name.");
      } else {
        setErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  function changePhone() {
    setStep("phone");
    setCode("");
    setName("");
    setCompanyName("");
    setEmail("");
    setErr(null);
    setInfo(null);
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    );
  }

  if (me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 text-sm text-slate-500 dark:text-slate-400">
        Redirecting…
      </div>
    );
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-slate-50 dark:bg-slate-900">
      {/* Theme toggle floating in the top-right corner — accessible on
          BOTH the pitch column (desktop) and the form column (mobile),
          so a user landing here in dark-system can flip back without
          having to sign up first. */}
      <div className="fixed top-3 right-3 z-50">
        <ThemeToggleButton />
      </div>

      {/* LEFT pitch.
          Dark gradient: indigo-900 (deep) → indigo-950 (mid) → slate-900
          (bottom right). Solid colors, not alpha-blended, so the pitch
          column reads as a richly tinted indigo panel against the slate
          page background instead of a flat shadow. */}
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-100 via-indigo-50 to-white dark:from-indigo-900 dark:via-indigo-950 dark:to-slate-900 px-6 py-12 sm:px-12 lg:flex lg:flex-col lg:justify-between lg:px-16 lg:py-20">
        {/* Soft radial glow up top — only visible in dark mode, gives
            the gradient panel a "light source" feel so it doesn't look
            like a flat color wash. */}
        <div className="pointer-events-none absolute -top-32 -left-32 hidden h-96 w-96 rounded-full bg-indigo-500/20 blur-3xl dark:block" />
        <div className="pointer-events-none absolute -bottom-40 -right-20 hidden h-96 w-96 rounded-full bg-indigo-400/10 blur-3xl dark:block" />

        <div className="relative">
          <Link href="/" className="inline-flex items-center gap-2 text-indigo-700/80 dark:text-indigo-300/80 hover:text-slate-900 dark:hover:text-white">
            <span className="text-lg">←</span>
            <span className="text-sm">Back to home</span>
          </Link>

          <h1 className="mt-10 text-4xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-5xl">
            Run payroll like a calm Monday morning.
          </h1>

          <p className="mt-5 max-w-xl text-base text-indigo-700 dark:text-indigo-200">
            Create your Amigo&apos;s PayRoll account in under a minute. You&apos;ll be the
            company admin — invite your team afterwards from the dashboard.
          </p>
        </div>

        <ul className="relative mt-10 space-y-3 text-sm text-indigo-700 dark:text-indigo-200">
          {[
            "Free to start — no card required",
            "Built around Indian payroll (PF, ESI, TDS, HRA)",
            "Add employees later with a single invite link",
          ].map((line) => (
            <li key={line} className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 dark:bg-indigo-400/20 text-indigo-700 dark:text-indigo-200 ring-1 ring-transparent dark:ring-indigo-400/30">
                ✓
              </span>
              {line}
            </li>
          ))}
        </ul>
      </section>

      {/* RIGHT form.
          In dark mode the form column sits inside a slate-800 card with
          a 1px border so it has clear separation from the slate-900
          page background — without this the right side reads as a flat
          void next to the rich indigo pitch column. */}
      <section className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-md dark:rounded-2xl dark:border dark:border-slate-700 dark:bg-slate-800 dark:p-7 dark:shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
          <div className="mb-6 flex items-center justify-between">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-500/15 text-lg font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
                ₹
              </div>
              <span className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Amigo&apos;s PayRoll
              </span>
            </Link>
          </div>

          {/* STEP 1: phone */}
          {step === "phone" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Sign up or sign in
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Just enter your phone — we&apos;ll send a one-time code. If you already
                have an account you go straight to the dashboard. New here? We&apos;ll
                ask for your company in one more step.
              </p>

              <form onSubmit={sendCode} className="mt-6 space-y-4">
                <Field
                  label="Phone"
                  value={phone}
                  onChange={setPhone}
                  type="tel"
                  autoFocus
                  required
                  hint="Indian mobile? 10 digits is fine — we add +91 automatically."
                />

                {err && <ErrorBanner>{err}</ErrorBanner>}

                <PrimaryButton disabled={busy}>
                  {busy ? "Sending code…" : "Send code"}
                </PrimaryButton>
              </form>

              <p className="mt-6 text-center text-[11px] text-slate-500 dark:text-slate-400">
                Note: only company owners sign up here. Employees get an invite link
                from their admin.
              </p>
            </>
          )}

          {/* STEP 2: code */}
          {step === "code" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Enter your code
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Code sent to{" "}
                <span className="font-medium text-slate-900 dark:text-slate-100">{normalizePhone(phone)}</span>{" "}
                <button
                  type="button"
                  onClick={changePhone}
                  className="ml-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  change number
                </button>
              </p>

              <form onSubmit={verifyCode} className="mt-6 space-y-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">6-digit code</span>
                  <input
                    autoFocus
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoComplete="one-time-code"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-center text-2xl tracking-[0.5em] font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                    placeholder="------"
                  />
                </label>

                {info && !err && (
                  <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
                    {info}
                  </div>
                )}

                {err && <ErrorBanner>{err}</ErrorBanner>}

                <PrimaryButton disabled={busy || code.length !== 6}>
                  {busy ? "Verifying…" : "Verify"}
                </PrimaryButton>

                <button
                  type="button"
                  onClick={() => sendCode()}
                  disabled={busy || cooldown > 0}
                  className="w-full text-center text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
                >
                  {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                </button>
              </form>
            </>
          )}

          {/* STEP 3: details (only if account is new) */}
          {step === "details" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Last step
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Phone{" "}
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {normalizePhone(phone)}
                </span>{" "}
                verified ✓ — tell us who you are.
              </p>

              <form onSubmit={finishSignup} className="mt-6 space-y-4">
                <Field
                  label="Your name *"
                  value={name}
                  onChange={setName}
                  required
                  autoFocus
                />
                <Field
                  label="Company name *"
                  value={companyName}
                  onChange={setCompanyName}
                  required
                  hint="You'll be the Owner. Add employees from the dashboard."
                />
                <Field
                  label="Email (optional)"
                  value={email}
                  onChange={setEmail}
                  type="email"
                  hint="Useful for payslip delivery and password recovery later."
                />

                {err && <ErrorBanner>{err}</ErrorBanner>}

                <PrimaryButton disabled={busy}>
                  {busy ? "Creating account…" : "Create account & sign in"}
                </PrimaryButton>

                <button
                  type="button"
                  onClick={changePhone}
                  className="w-full text-center text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Use a different phone
                </button>
              </form>
            </>
          )}

          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-indigo-600 dark:text-indigo-300 hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}

// -------- shared bits --------

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  autoFocus,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  autoFocus?: boolean;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      <input
        type={type}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
      {hint && <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

function PrimaryButton({
  disabled,
  children,
}: {
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="w-full rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function ErrorBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
      {children}
    </div>
  );
}
