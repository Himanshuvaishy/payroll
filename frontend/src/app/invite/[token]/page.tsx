"use client";

import { use, useEffect, useState, FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, setToken, setCompanySlug } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PasswordInput } from "@/components/password-input";

type InviteData = {
  email: string | null;
  phone?: string | null;
  name?: string;
  role: string;
  company: { id: number; name: string; slug: string };
  department?: { name: string };
  designation?: { title: string };
  expires_at: string;
  // True when the invitee's email/phone matches an existing user in
  // the system (typically: they already work at another company on the
  // same Amigo's PayRoll deployment). Accepting just attaches a new
  // membership to that user — their existing password is unchanged
  // and any password typed into the form below is ignored server-side.
  existing_user?: boolean;
};

type AcceptResponse = {
  token: string;
  user: { id: number; name: string; email: string };
  company: { id: number; name: string; slug: string };
  role: string;
};

type LoadState =
  | { status: "loading" }
  | { status: "ok"; invite: InviteData }
  | { status: "error"; message: string };

export default function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const { refresh } = useAuth();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: InviteData }>(`/invitations/${token}`, { auth: false })
      .then((r) => setState({ status: "ok", invite: r.data }))
      .catch((e: Error) => {
        const msg = e.message || "";
        if (msg.includes("expired")) {
          setState({
            status: "error",
            message: "This invitation has expired. Ask your admin to send a new one.",
          });
        } else if (msg.includes("already_accepted")) {
          setState({
            status: "error",
            message: "This invitation has already been accepted. Please sign in.",
          });
        } else if (msg.includes("not_found")) {
          setState({
            status: "error",
            message: "Invitation not found. Check the link.",
          });
        } else {
          setState({ status: "error", message: msg || "Could not load invitation." });
        }
      });
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitErr(null);

    if (password.length < 8) {
      setSubmitErr("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setSubmitErr("Passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      const res = await api<AcceptResponse>(`/invitations/${token}/accept`, {
        method: "POST",
        body: { password },
        auth: false,
      });
      setToken(res.token);
      setCompanySlug(res.company.slug);
      await refresh();
      router.replace("/dashboard");
    } catch (e) {
      setSubmitErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-600 dark:text-slate-400">
        Loading invitation…
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">Can't accept this invitation</h1>
          <p className="mt-3 text-sm text-rose-700 dark:text-rose-300">{state.message}</p>
          <Link
            href="/login"
            className="mt-6 inline-block rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            Go to sign in
          </Link>
        </div>
      </div>
    );
  }

  const inv = state.invite;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-900 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 shadow-xl backdrop-blur">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-100 dark:bg-indigo-500/15 text-2xl font-bold text-indigo-600 dark:text-indigo-300 ring-1 ring-transparent dark:ring-indigo-400/30">
            ₹
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            You're invited to {inv.company.name}
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            as a <span className="font-medium uppercase">{inv.role}</span>
            {inv.department && <> in {inv.department.name}</>}
          </p>
        </div>

        {/* Identity readout — tinted slate so it pops out of the white/
            slate-800 card without becoming another card itself. */}
        <div className="mb-6 rounded-lg bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 px-4 py-3 text-sm">
          <div className="text-xs text-slate-500 dark:text-slate-400">{inv.email ? "Email" : "Phone"}</div>
          <div className="font-mono text-slate-900 dark:text-slate-100">{inv.email || inv.phone || "—"}</div>
        </div>

        {/* Multi-org notice: the same email/phone already has an account.
            Accepting just attaches another membership; existing password
            stays the same. The password field below is still required
            (form validation), but the value is ignored server-side for
            existing users. We surface the message so the invitee isn't
            confused into thinking we're about to overwrite their password. */}
        {inv.existing_user && (
          <div className="mb-6 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs leading-relaxed text-emerald-800 dark:text-emerald-200">
            <div className="font-semibold mb-1">✓ Existing account detected</div>
            We found an account with this {inv.email ? "email" : "phone"}.
            Accepting will add <span className="font-medium">{inv.company.name}</span> to
            your profile alongside your current company. Your existing
            password stays the same — anything you type below is ignored.
          </div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {inv.existing_user ? "Confirm (any 8+ chars, ignored)" : "Set your password *"}
            </span>
            <div className="mt-1">
              <PasswordInput
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <span className="mt-1 block text-[10px] text-slate-500 dark:text-slate-400">
              Minimum 8 characters
            </span>
          </label>

          <label className="block">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Confirm password *</span>
            <div className="mt-1">
              <PasswordInput
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          </label>

          {submitErr && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {submitErr}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 disabled:opacity-60"
          >
            {busy ? "Setting up…" : inv.existing_user ? "Accept & add to my profile" : "Accept & sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
