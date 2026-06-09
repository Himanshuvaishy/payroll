"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateTimeLong } from "@/lib/dates";

type Application = {
  id: string;
  status: string;
  cover_letter?: string | null;
  notes?: string | null;
  inserted_at?: string;
  status_updated_at?: string | null;
  joined_at?: string | null;
  payroll_employee_code?: string | null;
  job?: {
    id: string;
    title: string;
    slug: string;
    location_text?: string | null;
    company?: { id: number; name: string } | null;
  } | null;
};

const STATUS_BADGE: Record<string, string> = {
  applied: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  shortlisted: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  interview: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  offered: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  accepted: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  hired: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  joined: "bg-emerald-600 text-white",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  withdrawn: "bg-slate-100 text-slate-500",
};

const WITHDRAWABLE = ["applied", "shortlisted", "interview"];

export default function CandidateApplicationDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  const [app, setApp] = useState<Application | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    if (!params?.id) return;
    setLoading(true);
    api<{ data: Application }>(`/ats/candidate/applications/${params.id}`)
      .then((r) => setApp(r.data))
      .catch((e: unknown) => {
        const err = e as { body?: { error?: string }; message?: string };
        setError(err?.body?.error || err?.message || "Could not load this application");
      })
      .finally(() => setLoading(false));
  }, [params?.id]);

  async function withdraw() {
    if (!app) return;
    if (!confirm("Withdraw this application? You'll need to reapply if you change your mind.")) return;
    setWithdrawing(true);
    try {
      await api(`/ats/candidate/applications/${app.id}`, { method: "DELETE" });
      router.replace("/ats/candidate/applications");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Could not withdraw");
      setWithdrawing(false);
    }
  }

  if (loading) return <div className="text-sm text-slate-500">Loading…</div>;
  if (error || !app) {
    return (
      <div className="space-y-4">
        <Link
          href="/ats/candidate/applications"
          className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to all applications
        </Link>
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error || "Application not found."}
        </div>
      </div>
    );
  }

  const canWithdraw = WITHDRAWABLE.includes(app.status);
  const joined = app.status === "joined";

  return (
    <div className="space-y-5">
      <Link
        href="/ats/candidate/applications"
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← Back to all applications
      </Link>

      {/* Joined celebration */}
      {joined && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20 p-6">
          <div className="text-3xl">🎉</div>
          <div className="mt-2 text-lg font-bold text-emerald-900 dark:text-emerald-200">
            You've joined!
          </div>
          {app.payroll_employee_code && (
            <p className="mt-1 text-sm text-emerald-800 dark:text-emerald-300">
              Your employee code is <strong className="font-mono">{app.payroll_employee_code}</strong>.
            </p>
          )}
          <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">
            Open{" "}
            <a
              href="https://payroll.amigo.gg"
              target="_blank"
              rel="noreferrer"
              className="underline font-semibold"
            >
              payroll.amigo.gg
            </a>{" "}
            and sign in with this same phone number to access your employee dashboard.
          </p>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {app.job?.title || "—"}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {app.job?.company?.name || "—"}
              {app.job?.location_text && ` · ${app.job.location_text}`}
            </p>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-500">
              {app.inserted_at && `Applied ${formatDateTimeLong(app.inserted_at)}`}
              {app.status_updated_at && (
                <>
                  {" "}
                  · Last update {formatDateTimeLong(app.status_updated_at)}
                </>
              )}
            </p>
          </div>
          <span
            className={`shrink-0 inline-flex rounded-full px-3 py-1 text-xs font-bold capitalize ${STATUS_BADGE[app.status] || "bg-slate-100 text-slate-700"}`}
          >
            {app.status}
          </span>
        </div>

        {app.cover_letter && (
          <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-700">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Your cover letter
            </div>
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {app.cover_letter}
            </p>
          </div>
        )}

        {app.notes && (
          <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-700">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Notes from the team
            </div>
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {app.notes}
            </p>
          </div>
        )}

        {app.job?.slug && (
          <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-700">
            <Link
              href={`/ats/jobs/${app.job.slug}`}
              className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              View original job post →
            </Link>
          </div>
        )}
      </div>

      {canWithdraw && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Need to withdraw?
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            You can withdraw while the application is still under review. This can't be undone.
          </p>
          <button
            onClick={withdraw}
            disabled={withdrawing}
            className="mt-3 rounded-lg border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/30 px-4 py-2 text-sm font-semibold transition disabled:opacity-50"
          >
            {withdrawing ? "Withdrawing…" : "Withdraw application"}
          </button>
        </div>
      )}
    </div>
  );
}
