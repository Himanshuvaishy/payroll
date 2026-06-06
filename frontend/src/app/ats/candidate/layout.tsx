"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { api, clearAtsToken, getAtsToken } from "@/lib/api";

/**
 * Shell for all /ats/candidate/* routes. Mirrors the employer-side
 * shell at app/ats/employer/layout.tsx but:
 *   - guards on active_role === "candidate" (not employer)
 *   - has a different navigation set
 *   - DOESN'T render the [Payroll | ATS] ModeToggle pill — candidates
 *     are not payroll users, that toggle would 404 for them
 *
 * Auth chain (single check):
 *   - ats_token must exist + auth/me must return active_role=candidate
 *   - otherwise bounce to /ats/sign-in
 */
export default function AtsCandidateLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<{ name: string | null; phone: string } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getAtsToken()) {
      router.replace("/ats/sign-in");
      return;
    }
    api<{ user: { name: string | null; phone: string; active_role: string | null } }>(
      "/ats/auth/me"
    )
      .then((r) => {
        if (r.user?.active_role !== "candidate") {
          router.replace("/ats/sign-in");
          return;
        }
        setMe({ name: r.user.name, phone: r.user.phone });
        setReady(true);
      })
      .catch(() => {
        clearAtsToken();
        router.replace("/ats/sign-in");
      });
  }, [router]);

  function signOut() {
    clearAtsToken();
    router.replace("/ats");
  }

  const navItems: { href: string; label: string; icon: string }[] = [
    { href: "/ats/candidate/dashboard", label: "Dashboard", icon: "🏠" },
    { href: "/ats/candidate/applications", label: "My Applications", icon: "📋" },
    { href: "/ats/candidate/profile", label: "Profile", icon: "👤" },
    { href: "/ats/jobs", label: "Browse jobs", icon: "💼" },
  ];

  if (!ready) {
    return (
      <div className="text-sm text-slate-500 dark:text-slate-400">Loading…</div>
    );
  }

  return (
    <div className="-mx-4 sm:-mx-6 lg:-mx-8 -my-6 min-h-[calc(100vh-3.5rem)] bg-slate-50 dark:bg-slate-950">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 top-14 hidden lg:flex w-64 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {me?.name || me?.phone || "Candidate"}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Candidate mode</div>
        </div>

        <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
          Your account
        </div>
        <nav className="px-2 flex-1 space-y-1">
          {navItems.map((item) => {
            const active = pathname === item.href || pathname?.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                  active
                    ? "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-semibold"
                    : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                }`}
              >
                <span className="text-base">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          <button
            onClick={signOut}
            className="w-full rounded-lg px-3 py-2 text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition text-left"
          >
            ↪ Sign out
          </button>
        </div>
      </aside>

      <div className="lg:ml-64 flex flex-col min-h-[calc(100vh-3.5rem)]">
        <div className="sticky top-14 z-[5] backdrop-blur bg-white/80 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
          <div className="flex h-12 items-center justify-between px-4 sm:px-6">
            <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Candidate
            </span>
            <div className="flex items-center gap-2">
              <ThemeToggleButton />
              <button
                onClick={signOut}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>

        {/* Mobile nav: lg:hidden horizontal pill row */}
        <div className="lg:hidden border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2 overflow-x-auto">
          <div className="flex gap-2 min-w-max">
            {navItems.map((item) => {
              const active = pathname === item.href || pathname?.startsWith(item.href + "/");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  }`}
                >
                  <span>{item.icon}</span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="flex-1 p-4 sm:p-6 md:p-8">{children}</div>
      </div>
    </div>
  );
}
