"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { api, getAtsToken } from "@/lib/api";

/**
 * Shell for /ats/* routes.
 *
 * Two modes based on the URL:
 *   • `/ats/employer/*`  → pass-through (the employer layout below this
 *                          renders its own full sidebar + topbar).
 *   • `/ats/candidate/*` → pass-through (the candidate layout renders
 *                          its own sidebar + topbar).
 *   • Anything else (`/ats/jobs`, `/ats/jobs/[slug]`, `/ats/apply/...`,
 *                    `/ats/sign-in`) → public candidate-facing shell
 *                    with wordmark + Sign-in/My-applications CTA +
 *                    theme toggle.
 *
 * Without the path check, both this header AND the child layout's
 * topbar would render, producing the double-header + double theme-
 * toggle the screenshot showed.
 */
export default function AtsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "";

  const isPrivate =
    pathname.startsWith("/ats/employer") || pathname.startsWith("/ats/candidate");

  // Pass-through for authenticated sub-trees — they own their own chrome.
  if (isPrivate) {
    return <>{children}</>;
  }

  return <PublicShell>{children}</PublicShell>;
}

function PublicShell({ children }: { children: React.ReactNode }) {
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
            className="flex items-center gap-2 text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
          >
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 text-white text-xs font-bold">
              A
            </span>
            <span>Amigo ATS</span>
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
