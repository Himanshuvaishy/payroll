"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { api, setCompanySlug, setToken, type LoginResponse } from "@/lib/api";
import { LanguageSwitcher, useT } from "@/lib/i18n";
import { PasswordInput } from "@/components/password-input";
import { ThemeToggleButton } from "@/components/theme-toggle";

type Step = "identify" | "password" | "otp" | "signup";
type Mode = "email" | "phone" | "unknown";

function detectMode(value: string): Mode {
  const v = value.trim();
  if (!v) return "unknown";
  if (v.includes("@")) return "email";
  if (/^[+\d][\d\s\-()]{5,}$/.test(v)) return "phone";
  return "unknown";
}

// Auto-prefix +91 for 10-digit Indian mobile numbers entered without code.
function normalizePhone(raw: string): string {
  const v = raw.trim().replace(/[\s\-()]/g, "");
  if (!v) return v;
  if (v.startsWith("+")) return v;
  // Bare 10-digit Indian mobile (starts 6/7/8/9)
  if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
  // 12 digits starting with 91 → add the +
  if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
  // 11 digits starting with 0 → strip the leading 0 and prepend +91
  if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
  return v;
}

export default function HomePage() {
  const { loading, me, refresh, logout } = useAuth();
  const router = useRouter();
  const { t } = useT();

  const [step, setStep] = useState<Step>("identify");
  // Phone is the default identifier — most staff (kitchen team) only have
  // a phone number, no email. The email input is hidden behind a "Sign in
  // with email instead" link for admins/owners (Shashank etc.) who do
  // have email. Default to phone view; toggle to email on demand.
  const [signInMethod, setSignInMethod] = useState<"phone" | "email">("phone");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  // `identifier` keeps the original semantics for the password / OTP steps
  // (it stores whichever value was submitted on the identify step).
  const [identifier, setIdentifier] = useState("");
  const [resolvedMode, setResolvedMode] = useState<"email" | "phone">("email");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [signupName, setSignupName] = useState("");
  const [signupCompany, setSignupCompany] = useState("");

  // Already signed in? send to dashboard.
  useEffect(() => {
    if (!loading && me) router.replace("/dashboard");
  }, [loading, me, router]);

  // If we just got bounced here because the backend revoked our session
  // (admin flipped status from "active" to "terminated"), show the
  // reason instead of staying silent. The api helper stashes the
  // message in sessionStorage right before forcing the redirect.
  // Added 2026-06-04 alongside the ex-employee block.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reason = sessionStorage.getItem("payroll_signout_reason");
    if (reason) {
      setErr(reason);
      sessionStorage.removeItem("payroll_signout_reason");
    }
  }, []);

  // Resend cooldown countdown
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 text-sm text-slate-500 dark:text-slate-400">
        Loading…
      </div>
    );
  }

  // Already signed-in flash protection
  if (me) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-900 px-6 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-500/15 text-2xl font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
          ₹
        </div>
        <div className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          {t("welcomeBack")}, {me.user.name.split(" ")[0]}
        </div>
        <Link
          href="/dashboard"
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
        >
          → Dashboard
        </Link>
        <button onClick={logout} className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200">
          {t("sign_out")}
        </button>
      </div>
    );
  }

  // ---- Step handlers ----

  async function onIdentifierSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setInfo(null);

    const emailTrim = email.trim();
    const phoneTrim = phone.trim();

    // Neither filled → ask for one
    if (!emailTrim && !phoneTrim) {
      setErr("Enter either your email or phone number.");
      return;
    }

    // Email takes priority if both are filled — password flow is shorter.
    if (emailTrim) {
      if (!emailTrim.includes("@")) {
        setErr("That doesn't look like a valid email address.");
        return;
      }
      setIdentifier(emailTrim);
      setResolvedMode("email");
      setStep("password");
      return;
    }

    // Phone-only path → auto-prefix +91 for bare Indian mobiles.
    const phoneNorm = normalizePhone(phoneTrim);
    if (!/^[+\d][\d\s\-()]{5,}$/.test(phoneNorm)) {
      setErr("That doesn't look like a valid phone number.");
      return;
    }
    setIdentifier(phoneNorm);
    setResolvedMode("phone");

    setBusy(true);
    try {
      const res = await api<{ sent: boolean; channels?: string[] }>(
        "/auth/otp/request",
        { method: "POST", body: { phone: phoneNorm }, auth: false }
      );
      const ch = (res.channels || []).join(", ") || "your phone";
      setInfo(`Code sent via ${ch}. Check your messages — it expires in 5 minutes.`);
      setCooldown(30);
      setStep("otp");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send code");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (cooldown > 0) return;
    setErr(null);
    setBusy(true);
    try {
      await api("/auth/otp/request", {
        method: "POST",
        body: { phone: normalizePhone(identifier) },
        auth: false,
      });
      setInfo("Code re-sent.");
      setCooldown(30);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not resend");
    } finally {
      setBusy(false);
    }
  }

  async function onPasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await api<LoginResponse>("/auth/login", {
        method: "POST",
        body: {
          identifier: detectMode(identifier) === "phone" ? normalizePhone(identifier) : identifier.trim(),
          password,
        },
        auth: false,
      });
      setToken(res.token);
      if (res.memberships.length > 1) {
        router.replace("/select-company");
      } else {
        if (res.memberships[0]?.company.slug) setCompanySlug(res.memberships[0].company.slug);
        await refresh();
        router.replace("/dashboard");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  }

  async function onCodeSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await api<LoginResponse & { needs_signup?: boolean }>(
        "/auth/otp/verify",
        {
          method: "POST",
          body: { phone: normalizePhone(identifier), code },
          auth: false,
        }
      );

      if (res.needs_signup) {
        setInfo("Phone verified! Just two more details and you're in.");
        setStep("signup");
        return;
      }

      setToken(res.token);
      if (res.memberships.length > 1) {
        router.replace("/select-company");
      } else {
        if (res.memberships[0]?.company.slug) setCompanySlug(res.memberships[0].company.slug);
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

  async function onSignupSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const name = signupName.trim();
    const companyName = signupCompany.trim();
    if (!name || !companyName) {
      setErr("Both name and company are required.");
      return;
    }

    setBusy(true);
    try {
      // Reuse the same OTP code (still valid until consumed) to create account.
      const res = await api<LoginResponse>("/auth/otp/verify", {
        method: "POST",
        body: {
          phone: normalizePhone(identifier),
          code,
          name,
          company_name: companyName,
        },
        auth: false,
      });
      setToken(res.token);
      if (res.memberships && res.memberships.length > 1) {
        router.replace("/select-company");
      } else {
        if (res.memberships?.[0]?.company.slug) setCompanySlug(res.memberships[0].company.slug);
        await refresh();
        router.replace("/dashboard");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Sign up failed";
      if (msg.includes("expired") || msg.includes("not_found")) {
        setErr("Verification expired. Please request a new code.");
        setStep("identify");
      } else {
        setErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  function changeIdentifier() {
    setStep("identify");
    setEmail("");
    setPhone("");
    setIdentifier("");
    setPassword("");
    setCode("");
    setSignupName("");
    setSignupCompany("");
    setErr(null);
    setInfo(null);
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-slate-50 dark:bg-slate-900">
      {/* LEFT: pitch.
          Dark gradient: indigo-900 → indigo-950 → slate-900 with two soft
          radial glows so the panel reads as a richly tinted "indigo room"
          and never as a flat color wash. Light gradient kept identical to
          before so the existing pastel pitch is unchanged on light. */}
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-100 via-indigo-50 to-white dark:from-indigo-900 dark:via-indigo-950 dark:to-slate-900 px-6 py-12 sm:px-12 lg:flex lg:flex-col lg:justify-between lg:px-16 lg:py-20">
        <div className="absolute inset-0 pointer-events-none opacity-40 [background-image:radial-gradient(circle_at_20%_10%,rgba(129,140,248,0.25),transparent_45%),radial-gradient(circle_at_80%_70%,rgba(99,102,241,0.18),transparent_55%)]" />
        {/* Dark-only soft glows — same idea as the radial gradient overlay
            above but visible against the deeper indigo-900 dark panel
            (where the light radial blends to near-invisible). */}
        <div className="pointer-events-none absolute -top-32 -left-32 hidden h-96 w-96 rounded-full bg-indigo-500/25 blur-3xl dark:block" />
        <div className="pointer-events-none absolute -bottom-40 -right-20 hidden h-96 w-96 rounded-full bg-indigo-400/15 blur-3xl dark:block" />

        <div className="relative">
          <span className="inline-flex items-center gap-2 rounded-full border border-indigo-300 dark:border-indigo-400/30 bg-indigo-50 dark:bg-indigo-400/15 px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-indigo-700 dark:text-indigo-200">
            <span className="text-indigo-700 dark:text-indigo-200">✦</span> {t("builtFor")}
          </span>

          {/* h1 was text-white only — invisible on the light gradient.
              Fix: slate-900 in light, white in dark. */}
          <h1 className="mt-6 text-4xl font-semibold tracking-tight text-slate-900 dark:text-white sm:text-5xl lg:text-6xl">
            {t("appName")}
          </h1>

          <p className="mt-5 max-w-xl text-base text-indigo-700 dark:text-indigo-200 sm:text-lg">
            {t("taglineLong")}
          </p>
        </div>

        <ul className="relative mt-10 space-y-3 text-sm text-indigo-700 dark:text-indigo-200">
          {[
            { icon: "🕒", title: t("feature1Title"), body: t("feature1Body") },
            { icon: "📅", title: t("feature2Title"), body: t("feature2Body") },
            { icon: "₹", title: t("feature3Title"), body: t("feature3Body") },
          ].map((f) => (
            <li key={f.title} className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 backdrop-blur-sm p-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-400/20 text-base text-indigo-700 dark:text-indigo-200">
                {f.icon}
              </span>
              <div>
                {/* same invisible-on-light bug as the h1 above */}
                <div className="text-sm font-semibold text-slate-900 dark:text-white">{f.title}</div>
                <div className="text-xs text-indigo-700 dark:text-indigo-200">{f.body}</div>
              </div>
            </li>
          ))}
        </ul>

        <div className="relative mt-10 text-xs text-indigo-700/60 dark:text-indigo-200/70">{t("noCardRequired")}</div>
      </section>

      {/* RIGHT: smart sign-in */}
      <section className="flex flex-col justify-start px-5 pt-6 pb-12 sm:px-12 sm:py-12 lg:items-center lg:justify-center">
        {/* Mobile-only hero — gives the page real content at the top instead
            of empty space. Hidden on lg where the left pitch panel takes over.
            Dark gradient is solid indigo-900/950 (no alpha) so the hero
            reads as a tinted band on dark, not a faint shadow. */}
        <div className="lg:hidden mb-6 -mx-5 px-5 pt-2 pb-6 bg-gradient-to-br from-indigo-100/40 via-indigo-50 to-transparent dark:from-indigo-900 dark:via-indigo-950 dark:to-slate-900">
          <div className="flex items-center justify-between gap-2">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-400/20 text-xl font-bold text-indigo-700 dark:text-indigo-200 ring-1 ring-transparent dark:ring-indigo-400/30">
                ₹
              </div>
              <span className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                {t("appName")}
              </span>
            </Link>
            <div className="flex items-center gap-1">
              <ThemeToggleButton />
              <LanguageSwitcher variant="compact" />
            </div>
          </div>

          <span className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-indigo-300 dark:border-indigo-400/30 bg-indigo-50 dark:bg-indigo-400/15 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-indigo-700 dark:text-indigo-200">
            ✦ {t("builtFor")}
          </span>
          {/* h1 was text-white only — invisible on the pastel light hero.
              slate-900 light + white dark fixes both modes. */}
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {t("appName")}
          </h1>
          <p className="mt-2 text-sm text-indigo-700 dark:text-indigo-200">{t("taglineShort")}</p>
        </div>

        {/* On lg+ in dark mode, wrap the form column in a slate-800 card
            with a thin border so it has visual presence against the rich
            indigo pitch panel on the left. On mobile, the indigo hero
            band already provides the visual anchor so we don't add card
            chrome there (would feel boxed-in below a tinted band). */}
        <div className="w-full max-w-md lg:dark:rounded-2xl lg:dark:border lg:dark:border-slate-700 lg:dark:bg-slate-800 lg:dark:p-7 lg:dark:shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
          <div className="hidden lg:flex mb-8 items-center justify-between gap-2">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-500/15 text-lg font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
                ₹
              </div>
              <span className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">{t("appName")}</span>
            </Link>
            <div className="flex items-center gap-1">
              <ThemeToggleButton />
              <LanguageSwitcher variant="compact" />
            </div>
          </div>

          {/* STEP: identify */}
          {step === "identify" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {t("welcomeBack")}
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{t("taglineLong")}</p>

              <form onSubmit={onIdentifierSubmit} className="mt-8 space-y-4">
                {/* Phone-first layout (default). Kitchen staff don't have
                    email; admins/owners can click the "Use email instead"
                    link below to swap. */}
                {signInMethod === "phone" ? (
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      📱 Mobile number
                    </span>
                    <input
                      autoFocus
                      type="tel"
                      autoComplete="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        setErr(null);
                      }}
                      placeholder="+91 98XXXXXXXX"
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      We&apos;ll send a 6-digit code via SMS.
                      {!phone.trim().startsWith("+") &&
                        /^[6-9]\d{9}$/.test(phone.trim().replace(/[\s\-()]/g, "")) && (
                          <span className="ml-1 text-indigo-700 dark:text-indigo-300">
                            → will dial as <b>+91 {phone.trim().replace(/[\s\-()]/g, "")}</b>
                          </span>
                        )}
                    </span>
                  </label>
                ) : (
                  <label className="block">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      ✉ Email address
                    </span>
                    <input
                      autoFocus
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setErr(null);
                      }}
                      placeholder="you@company.com"
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                      We&apos;ll ask for your password on the next step.
                    </span>
                  </label>
                )}

                {err && (
                  <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {err}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  {busy ? t("sending") : t("continueBtn")} →
                </button>

                {/* Swap link — small, secondary. Lets owner/admin reach
                    the email+password path; doesn't clutter the default
                    phone-only flow that 90% of staff use. */}
                <p className="text-center text-xs text-slate-500 dark:text-slate-400">
                  {signInMethod === "phone" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSignInMethod("email");
                        // Clear the inactive field so submit can't pick
                        // up a stale value from before the toggle.
                        setPhone("");
                        setErr(null);
                      }}
                      className="text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      Sign in with email instead
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSignInMethod("phone");
                        setEmail("");
                        setErr(null);
                      }}
                      className="text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      Use mobile number instead
                    </button>
                  )}
                </p>
              </form>
            </>
          )}

          {/* STEP: password (after email) */}
          {step === "password" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {t("password")}
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Signing in as <span className="text-slate-800 dark:text-slate-200">{identifier}</span>{" "}
                <button
                  type="button"
                  onClick={changeIdentifier}
                  className="ml-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  change
                </button>
              </p>

              <form onSubmit={onPasswordSubmit} className="mt-8 space-y-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{t("password")}</span>
                  <div className="mt-1">
                    <PasswordInput
                      autoFocus
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </label>

                <div className="flex justify-end">
                  <Link href="/forgot-password" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
                    {t("forgotPassword")}
                  </Link>
                </div>

                {err && (
                  <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {err}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  {busy ? t("signingIn") : t("ctaSignIn")}
                </button>
              </form>
            </>
          )}

          {/* STEP: OTP (after phone) */}
          {step === "otp" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {t("code6digit")}
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Code sent to <span className="text-slate-800 dark:text-slate-200">{identifier}</span>{" "}
                <button
                  type="button"
                  onClick={changeIdentifier}
                  className="ml-1 text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  change
                </button>
              </p>

              <form onSubmit={onCodeSubmit} className="mt-8 space-y-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{t("code6digit")}</span>
                  <input
                    autoFocus
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    autoComplete="one-time-code"
                    required
                    value={code}
                    onChange={(e) =>
                      setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-center text-2xl tracking-[0.5em] font-mono text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                    placeholder="••••••"
                  />
                </label>

                {info && !err && (
                  <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
                    {info}
                  </div>
                )}

                {err && (
                  <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {err}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  {busy ? t("verifying") : t("verifyAndSignIn")}
                </button>

                <button
                  type="button"
                  onClick={resendCode}
                  disabled={busy || cooldown > 0}
                  className="w-full text-center text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
                >
                  {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                </button>
              </form>
            </>
          )}

          {/* STEP: signup (after OTP verifies an unknown phone) */}
          {step === "signup" && (
            <>
              <h2 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Quick setup
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Phone <span className="text-slate-800 dark:text-slate-200">{identifier}</span> verified ✓ —
                tell us who you are.
              </p>

              <form onSubmit={onSignupSubmit} className="mt-8 space-y-4">
                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Your name</span>
                  <input
                    autoFocus
                    required
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Company name</span>
                  <input
                    required
                    value={signupCompany}
                    onChange={(e) => setSignupCompany(e.target.value)}
                    placeholder="The Salad House"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    You&apos;ll be the Owner. Add employees from the dashboard.
                  </span>
                </label>

                {info && !err && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    {info}
                  </div>
                )}

                {err && (
                  <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                    {err}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
                >
                  {busy ? "Creating account…" : "Create account & sign in"}
                </button>

                <button
                  type="button"
                  onClick={changeIdentifier}
                  className="w-full text-center text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Use a different phone
                </button>
              </form>
            </>
          )}

          <p className="mt-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {t("newCompany")}{" "}
            <Link href="/register" className="font-medium text-indigo-600 dark:text-indigo-300 hover:underline">
              {t("ctaCreateAccount")}
            </Link>
          </p>

          <p className="mt-3 text-center text-[10px] text-slate-600 dark:text-slate-400">{t("employeeNote")}</p>

          {/* Direct APK download for kitchen staff. We don't have the
              app on the Play Store yet (no developer console), so we
              ship a signed APK from our own CDN. The link sits below
              the form so it's only obvious to folks who've already
              read the sign-in copy — keeps the hero clean. */}
          <div className="mt-6 flex flex-col items-center gap-1.5">
            <a
              href="/uploads/app/payroll-mobile.apk"
              download
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition"
            >
              <span aria-hidden>⬇</span>
              Download Android app
              <span className="text-[10px] text-emerald-600/80 dark:text-emerald-200/70">(.apk · 24 MB)</span>
            </a>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              iPhone users — open this site in Safari for now
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
