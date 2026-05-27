"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

const DELETED = [
  "Your profile — name, phone, email, and photo — and your login.",
  "Your attendance records, check-in selfies, and captured locations.",
  "Documents you uploaded and reimbursement claims you submitted.",
];

export default function AccountDeletionPage() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; message: string }>(
        "/account-deletion-requests",
        { method: "POST", body: { name, contact, reason }, auth: false }
      );
      setDone(res.message);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 shadow-xl">
        <Link
          href="/privacy"
          className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
        >
          ← Privacy policy
        </Link>

        <div className="mt-6 mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-500/15 text-2xl font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
            ₹
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Delete your account
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Request deletion of your Amigo Payroll account and personal data.
          </p>
        </div>

        {done ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-sm text-emerald-700 dark:text-emerald-300">
              ✓ {done}
            </div>
            <Link
              href="/login"
              className="block w-full rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-center text-sm text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Back to sign in
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-4">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                What gets deleted:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {DELETED.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
              <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                We action requests within 30 days. Some payroll and tax records
                may be retained where your employer or the law requires it.
              </p>
            </div>

            <form onSubmit={onSubmit} className="space-y-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Name (optional)
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Email or phone on your account
                </span>
                <input
                  type="text"
                  autoComplete="username"
                  required
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder="you@company.com or +91 98XXXXXXXX"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Reason (optional)
                </span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  placeholder="Anything you'd like us to know"
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>

              {err && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {err}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {busy ? "Sending…" : "Request account deletion"}
              </button>
            </form>

            <p className="mt-6 text-center text-[11px] text-slate-500 dark:text-slate-400">
              See our{" "}
              <Link
                href="/privacy"
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                privacy policy
              </Link>{" "}
              for what we collect and how deletion works.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
