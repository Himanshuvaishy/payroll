"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { api, getAtsToken } from "@/lib/api";

/**
 * PUBLIC shell for /ats/* — candidate-facing job board + sign-in +
 * apply flow. Deliberately bare: just a wordmark on the left and a
 * "Sign in" CTA (or "My applications" if a candidate token is in
 * localStorage) on the right. No auth check — children are responsible
 * for guarding their own routes.
 *
 * The previous version of this file had the employer-side sidebar +
 * a payroll_token auth guard. That has moved one level deeper into
 * app/ats/employer/layout.tsx so the public candidate routes
 * (/ats/jobs, /ats/apply/..., /ats/sign-in) don't inherit it.
 */
export default function AtsPublicLayout({ children }: { children: React.ReactNode }) {
  // Resolve "am I signed in as a candidate?" client-side so the header
  // can flip between "Sign in" and "My applications". Optimistic: the
  // /ats/auth/me call is best-effort — if it fails we just show the
  // signed-out state.
  const [isCandidate, setIsCandidate] = useState(false);

  useEffect(() => {
    if (!getAtsToken()) {
      setIsCandidate(false);
      return;
    }
    api<{ user: { active_role: string | null } }>("/ats/auth/me")
      .then((r) => setIsCandidate(r.user?.active_role === "candidate"))
      .catch(() => setIsCandidate(false));
  }, []);

  return (
    <div className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-10 backdrop-blur bg-white/80 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-6xl mx-auto flex h-14 items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            href="/ats/jobs"
            className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
          >
            Amigo ATS
          </Link>
          <div className="flex items-center gap-2">
            {isCandidate ? (
              <Link
                href="/ats/candidate/applications"
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition"
              >
                My applications
              </Link>
            ) : (
              <Link
                href="/ats/sign-in"
                className="rounded-lg px-3 py-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition"
              >
                Sign in
              </Link>
            )}
            <ThemeToggleButton />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {children}
      </main>
    </div>
  );
}
