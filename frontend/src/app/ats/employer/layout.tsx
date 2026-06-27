"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ModeToggle } from "@/components/mode-toggle";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { getAtsToken, getToken } from "@/lib/api";

/**
 * Shell for ALL /ats/employer/* routes. Sidebar + topbar + auth
 * guard. Lives one level deeper than app/ats/layout.tsx so that the
 * PUBLIC candidate-facing pages (/ats/jobs/...) don't inherit the
 * employer chrome or the payroll-auth requirement.
 *
 * Auth chain:
 *   1. payroll_token must exist (otherwise → /login)
 *   2. ats_token must exist (otherwise → /dashboard so the
 *      ModeToggle can mint one on the next click)
 *
 * The parent app/ats/layout.tsx returns null-chrome for /ats/employer/*
 * (i.e. it doesn't render its public header), so the ATS layout you
 * see is owned entirely by this file.
 */
export default function AtsEmployerLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "";
  const router = useRouter();

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    if (!getAtsToken()) {
      router.replace("/dashboard");
    }
  }, [router]);

  // Labels + order mirror THN India's employer panel (Himanshu
  // 2026-06-18 "names should be like this"): Job Listings / Applicants /
  // Talent pool / Hiring Pipeline / Institutes. (THN calls Talent pool
  // "Applicants Database"; Himanshu kept our "Talent pool" wording.)
  // Interviews + Import resumes are Amigo-only extras, kept at the
  // bottom. THN's
  // Dashboard (removed here 2026-06-10), Company, Team Members and
  // WhatsApp Templates have no page yet — not added as dead links.
  const navItems: { href: string; label: string; icon: string }[] = [
    { href: "/ats/employer/dashboard", label: "Dashboard", icon: "🏠" },
    { href: "/ats/employer/jobs", label: "Job Listings", icon: "💼" },
    { href: "/ats/employer/applicants", label: "Applicants", icon: "👥" },
    { href: "/ats/employer/talent-pool", label: "Talent pool", icon: "🗂️" },
    { href: "/ats/employer/pipeline", label: "Hiring Pipeline", icon: "📋" },
    { href: "/ats/employer/institutes", label: "Institutes", icon: "🎓" },
    { href: "/ats/employer/career-guide", label: "Career & Salary", icon: "📈" },
    { href: "/ats/employer/interviews", label: "Interviews", icon: "🎯" },
    { href: "/ats/employer/import", label: "Import resumes", icon: "📥" },
    { href: "/ats/employer/company", label: "Company", icon: "🏢" },
    { href: "/ats/employer/team", label: "Team Members", icon: "🧑‍🤝‍🧑" },
    { href: "/ats/employer/wa-templates", label: "WhatsApp Templates", icon: "💬" },
  ];

  const pageLabel =
    navItems.find((n) => pathname.startsWith(n.href))?.label || "ATS";

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <aside className="fixed inset-y-0 left-0 hidden lg:flex w-64 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {/* Brand mark — gradient avatar + label */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 text-white text-sm font-bold shadow-sm">
              A
            </span>
            <div>
              <div className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                Amigo ATS
              </div>
              <div className="text-[11px] text-slate-500 leading-tight">
                Hire smarter
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 pt-4 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          Hire workflow
        </div>
        <nav className="px-2 flex-1 space-y-0.5">
          {navItems.map((item) => {
            const active = pathname.startsWith(item.href);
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

        {/* Footer pill — quick public link to share */}
        <div className="px-3 pb-4 pt-3 border-t border-slate-200 dark:border-slate-800">
          <a
            href="/ats/jobs"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition"
          >
            <span>🌐</span>
            <span>View public job board ↗</span>
          </a>
        </div>
      </aside>

      <main className="lg:ml-64 flex flex-col min-h-screen">
        <div className="sticky top-0 z-10 backdrop-blur bg-white/80 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
          <div className="flex h-14 items-center justify-between px-4 sm:px-6">
            <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {pageLabel}
              </span>
            </div>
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
