"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth";

export default function LandingPreview() {
  const { loading, me, logout } = useAuth();
  const signedIn = !!me;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <TopNav signedIn={signedIn} loading={loading} userName={me?.user.name} onSignOut={logout} />

      <div className="grid min-h-[calc(100vh-3.5rem)] grid-cols-1 lg:grid-cols-2">
        {/* LEFT: pitch */}
        <section className="relative overflow-hidden bg-gradient-to-br from-indigo-900 via-indigo-950 to-slate-950 px-6 py-12 sm:px-12 lg:px-16 lg:py-20 flex flex-col justify-between">
          <div className="absolute inset-0 pointer-events-none opacity-40 [background-image:radial-gradient(circle_at_20%_10%,rgba(129,140,248,0.25),transparent_45%),radial-gradient(circle_at_80%_70%,rgba(99,102,241,0.18),transparent_55%)]" />

          <div className="relative">
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3 py-1 text-[11px] font-medium uppercase tracking-wider text-indigo-200">
              <span className="text-indigo-300">✦</span> Built for Indian payroll
            </span>

            <h1 className="mt-6 text-4xl font-semibold tracking-tight text-white sm:text-5xl lg:text-6xl">
              Payroll, attendance &amp; reimbursements{" "}
              <span className="text-indigo-300">in one calm dashboard.</span>
            </h1>

            <p className="mt-5 max-w-xl text-base text-indigo-100/80 sm:text-lg">
              AmigoPay runs your monthly pay cycle, tracks check-ins, lets employees apply for
              leave, and keeps tax declarations tidy — without the spreadsheet chaos.
            </p>
          </div>

          <ul className="relative mt-10 grid gap-4 sm:grid-cols-2 lg:max-w-xl">
            <Feature icon="₹" title="Run pay in minutes" body="Draft, generate and lock pay runs with payslips ready for download." />
            <Feature icon="🕒" title="Attendance & leave" body="One-tap check-in, holiday calendar, and approvals out of the box." />
            <Feature icon="🧾" title="Reimbursements" body="Employees submit claims, you approve — all tied to the payslip." />
            <Feature icon="%" title="Tax & declarations" body="80C, HRA, regime selection — declared once, applied everywhere." />
          </ul>

          <div className="relative mt-10 flex items-center gap-3 text-xs text-indigo-200/70">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-400/20">🔒</span>
            Trusted by Indian SMB teams running real payroll, every month.
          </div>
        </section>

        {/* RIGHT: CTA panel */}
        <section className="flex items-center justify-center px-6 py-12 sm:px-12">
          <div className="w-full max-w-md text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/20 text-2xl font-bold text-indigo-400">
              ₹
            </div>

            {signedIn ? (
              <>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-100">
                  Welcome back, {me!.user.name.split(" ")[0]}.
                </h2>
                <p className="mt-2 text-sm text-slate-400">
                  You&apos;re signed in to{" "}
                  <span className="text-slate-200">{me!.company.name}</span>.
                </p>

                <div className="mt-8 flex flex-col gap-3">
                  <Link
                    href="/dashboard"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 py-3 text-sm font-medium text-white transition hover:bg-indigo-400"
                  >
                    Continue to dashboard →
                  </Link>
                  <button
                    onClick={logout}
                    className="inline-flex w-full items-center justify-center rounded-lg border border-slate-700 px-5 py-3 text-sm text-slate-200 hover:bg-slate-900"
                  >
                    Sign out
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-100">
                  Get started with AmigoPay
                </h2>
                <p className="mt-2 text-sm text-slate-400">
                  Free for up to 3 employees. No credit card. Set up in 2 minutes.
                </p>

                <div className="mt-8 flex flex-col gap-3">
                  <Link
                    href="/register"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-500 px-5 py-3 text-sm font-medium text-white transition hover:bg-indigo-400"
                  >
                    Create your AmigoPay account →
                  </Link>
                  <Link
                    href="/"
                    className="inline-flex w-full items-center justify-center rounded-lg border border-slate-700 px-5 py-3 text-sm text-slate-200 hover:bg-slate-900"
                  >
                    I already have an account — sign in
                  </Link>
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> No credit card
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Cancel anytime
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-emerald-400">✓</span> Email or phone OTP
                  </span>
                </div>

                <p className="mt-6 text-[10px] text-slate-600">
                  Employees: ask your admin for an invite link — you don&apos;t register here.
                </p>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function TopNav({
  signedIn,
  loading,
  userName,
  onSignOut,
}: {
  signedIn: boolean;
  loading: boolean;
  userName?: string;
  onSignOut: () => void;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-900/80 bg-slate-950/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-8">
        <Link href="/landing" className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/20 text-sm font-bold text-indigo-400">
            ₹
          </div>
          <span className="text-base font-semibold tracking-tight">AmigoPay</span>
        </Link>

        <div className="flex items-center gap-2">
          {loading ? null : signedIn ? (
            <>
              <span className="hidden text-xs text-slate-400 sm:inline">
                {userName ? `Hi, ${userName.split(" ")[0]}` : ""}
              </span>
              <button
                onClick={onSignOut}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-white"
              >
                Sign out
              </button>
              <Link
                href="/dashboard"
                className="rounded-lg bg-indigo-500 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-indigo-400"
              >
                Go to dashboard →
              </Link>
            </>
          ) : (
            <>
              <Link
                href="/"
                className="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:text-white"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-lg bg-indigo-500 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-indigo-400"
              >
                Get started
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function Feature({ icon, title, body }: { icon: string; title: string; body: string }) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-400/20 text-base text-indigo-200">
        {icon}
      </span>
      <div>
        <div className="text-sm font-semibold text-white">{title}</div>
        <div className="mt-1 text-xs text-indigo-100/70">{body}</div>
      </div>
    </li>
  );
}
