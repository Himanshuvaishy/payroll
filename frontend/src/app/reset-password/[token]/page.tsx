"use client";

import { FormEvent, use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, setToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PasswordInput } from "@/components/password-input";

type ResetResponse = {
  ok: boolean;
  token: string;
  user: { id: number; name: string; email: string };
};

export default function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const { refresh } = useAuth();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);

    if (password.length < 8) {
      setErr("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setErr("Passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      const res = await api<ResetResponse>("/auth/reset-password", {
        method: "POST",
        body: { token, password },
        auth: false,
      });
      // Sign them in immediately with the new session token
      setToken(res.token);
      await refresh();
      router.replace("/dashboard");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Reset failed";
      if (msg.includes("invalid") || msg.includes("expired")) {
        setErr("This reset link is invalid or has expired. Request a new one from the Forgot password page.");
      } else if (msg.includes("invalidated")) {
        setErr("This link is no longer valid — your password may have been changed already.");
      } else {
        setErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 shadow-xl">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-500/15 text-2xl font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
            ₹
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">Choose a new password</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            We&apos;ll sign you in automatically once you&apos;re done.
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">New password *</span>
            <div className="mt-1">
              <PasswordInput
                autoComplete="new-password"
                autoFocus
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">Minimum 8 characters.</span>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Confirm password *</span>
            <div className="mt-1">
              <PasswordInput
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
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
            {busy ? "Saving…" : "Set password & sign in"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Trouble?{" "}
          <Link href="/forgot-password" className="font-medium text-indigo-600 dark:text-indigo-300 hover:underline">
            Request a new link
          </Link>
        </p>
      </div>
    </div>
  );
}
