"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type AuthMe = {
  id: string;
  phone: string;
  name: string | null;
  roles: string[];
  active_role: string | null;
};

/**
 * ATS landing page. Minimal first cut — confirms the SSO handshake
 * landed correctly + offers tiles into the bigger ATS surface area
 * that Phase 3.5/4 will fill in.
 */
export default function AtsDashboardPage() {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Backend returns { user: {...} } not { data: {...} } — different
    // shape from payroll's /me. ThnWeb.AuthController.me/2 wraps under
    // the `user:` key.
    api<{ user: AuthMe }>("/ats/auth/me")
      .then((r) => setMe(r.user))
      .catch((e) => setError(e?.body?.error || "Could not load ATS profile"));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          ATS Dashboard
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Applicant Tracker — manage job posts, candidates, interviews, and
          offers in one place.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-4">
          <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            ⚠ ATS handshake issue
          </div>
          <div className="text-xs text-amber-800 dark:text-amber-300 mt-1">
            {error}. Toggle back to Payroll and try again.
          </div>
        </div>
      )}

      {me && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-700 p-4">
          <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
            ✅ Signed in as {me.name || me.phone}
          </div>
          <div className="text-xs text-emerald-800 dark:text-emerald-300 mt-1">
            Active role: <code className="font-mono">{me.active_role || "—"}</code> ·
            All roles: <code className="font-mono">{(me.roles || []).join(", ") || "—"}</code>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <DashCard
          href="/ats/employer/jobs"
          icon="💼"
          title="Job posts"
          subtitle="Create, edit, publish job openings"
        />
        <DashCard
          href="/ats/employer/applicants"
          icon="👥"
          title="Applicants"
          subtitle="Browse and review candidates"
        />
        <DashCard
          href="/ats/employer/pipeline"
          icon="📋"
          title="Pipeline"
          subtitle="Track candidates through hiring stages"
        />
        <DashCard
          href="/ats/employer/interviews"
          icon="🎯"
          title="Interviews"
          subtitle="Schedule + log interview feedback"
        />
        {/* "Back to Payroll" card removed — the topbar [Payroll | ATS]
            toggle already covers that direction. */}
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          How this works
        </div>
        <ul className="mt-3 text-sm text-slate-700 dark:text-slate-300 space-y-2">
          <li>
            • Toggling <strong>Payroll ⇄ ATS</strong> uses your same login —
            no second OTP needed.
          </li>
          <li>
            • Candidates managed here only become payroll employees when an
            admin clicks <strong>Mark as Joined</strong> on their accepted
            offer (coming in the next phase).
          </li>
          <li>
            • SMS / WhatsApp notifications go through the same Twilio rail
            as your existing payroll alerts.
          </li>
        </ul>
      </div>
    </div>
  );
}

function DashCard({
  href,
  icon,
  title,
  subtitle,
}: {
  href: string;
  icon: string;
  title: string;
  subtitle: string;
}) {
  return (
    <Link
      href={href}
      className="block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-sm transition"
    >
      <div className="text-2xl">{icon}</div>
      <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
        {title}
      </div>
      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        {subtitle}
      </div>
    </Link>
  );
}
