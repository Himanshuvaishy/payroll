"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ModeToggle } from "@/components/mode-toggle";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { getAtsToken, getToken } from "@/lib/api";

/**
 * Shell for the (ats) route group. Mirrors the payroll shell at a
 * structural level (topbar + sidebar + main) so the user feels like
 * they're still in the same app, just with a different content area.
 *
 * Auth guarantees: this layout is reached after the ModeToggle pill
 * has minted an ats_token via /api/v1/ats/sso-handoff. If the user
 * lands here directly (deep link, refresh, etc.) and has only a
 * payroll_token but no ats_token, we bounce back to /admin and let
 * them re-toggle — re-mint is a single API call.
 */
export default function AtsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    // Hard requirement: must already be signed in to payroll.
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    // Soft requirement: must have a fresh ats_token. If missing,
    // the easiest recovery is to bounce back and let the ModeToggle
    // re-handshake on the next click.
    if (!getAtsToken()) {
      router.replace("/admin/dashboard");
    }
  }, [router]);

  const navItems: { href: string; label: string; icon: string }[] = [
    { href: "/ats/employer/dashboard", label: "Dashboard", icon: "🏠" },
    { href: "/ats/employer/jobs", label: "Jobs", icon: "💼" },
    { href: "/ats/employer/applicants", label: "Applicants", icon: "👥" },
    { href: "/ats/employer/pipeline", label: "Pipeline", icon: "📋" },
    { href: "/ats/employer/interviews", label: "Interviews", icon: "🎯" },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden lg:flex w-64 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Amigo ATS
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Applicant tracker</div>
        </div>

        <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
          Hire
        </div>
        <nav className="px-2 flex-1 space-y-1">
          {navItems.map((item) => {
            const active = pathname === item.href;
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
      </aside>

      {/* Main */}
      <main className="lg:ml-64 flex flex-col min-h-screen">
        <div className="sticky top-0 z-10 backdrop-blur bg-white/80 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
          <div className="flex h-14 items-center justify-between px-4 sm:px-6">
            <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
              ATS Mode
            </span>
            <div className="flex items-center gap-2">
              <div className="hidden sm:block">
                <ModeToggle />
              </div>
              <ThemeToggleButton />
            </div>
          </div>
        </div>
        <div className="flex-1 p-4 sm:p-6 md:p-8">{children}</div>
      </main>
    </div>
  );
}
