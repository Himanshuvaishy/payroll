"use client";

import { useRouter, usePathname } from "next/navigation";
import { useState } from "react";
import { api, setAtsToken } from "@/lib/api";

/**
 * Pill in the topbar that switches between the Payroll view (default,
 * /admin/...) and the ATS view (/ats/...).
 *
 * When the user clicks **ATS** while in payroll mode:
 *   1. POST /api/v1/ats/sso-handoff (uses payroll_token)
 *   2. Backend mints a Guardian JWT for the matching thn_user
 *   3. We stash it as `ats_token` in localStorage
 *   4. router.push("/ats/employer/pipeline")  ← ATS landing page
 *      (was /dashboard until 2026-06-10 — dashboard removed, stub
 *      there now redirects here anyway)
 *
 * From then on every /api/ats/* call uses `ats_token` and every
 * /api/v1/* call uses `payroll_token`. Switching back to Payroll is a
 * plain `router.push("/admin/dashboard")` — no token refresh needed.
 */
export function ModeToggle() {
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);

  const isAts = pathname?.startsWith("/ats");

  async function switchToAts() {
    setBusy(true);
    try {
      // Path intentionally does NOT start with "/ats/" so the api
      // client picks payroll_token (not ats_token, which doesn't
      // exist yet — that's what this very call is going to mint).
      const res = await api<{ token: string; thn_user_id: string }>(
        "/ats-handoff",
        { method: "POST" }
      );
      setAtsToken(res.token);
      router.push("/ats/employer/dashboard");
    } catch (err) {
      console.error("ATS handoff failed", err);
      alert("Couldn't open ATS — please refresh and try again.");
    } finally {
      setBusy(false);
    }
  }

  function switchToPayroll() {
    // Payroll's main landing is /dashboard (sidebar's first item).
    // /admin/* are sub-pages; the dashboard itself lives at root level.
    router.push("/dashboard");
  }

  return (
    <div
      className="inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800 p-0.5 text-xs font-semibold"
      role="tablist"
      aria-label="Switch between Payroll and ATS"
    >
      <button
        type="button"
        role="tab"
        aria-selected={!isAts}
        onClick={switchToPayroll}
        disabled={busy || !isAts}
        className={`rounded-full px-3 py-1.5 transition ${
          !isAts
            ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm"
            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
        }`}
      >
        Payroll
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={!!isAts}
        onClick={switchToAts}
        disabled={busy || !!isAts}
        className={`rounded-full px-3 py-1.5 transition ${
          isAts
            ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm"
            : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
        }`}
      >
        {busy ? "…" : "ATS"}
      </button>
    </div>
  );
}
