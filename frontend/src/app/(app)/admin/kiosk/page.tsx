"use client";

/**
 * Kiosk Mode admin — manage the shared-phone attendance tokens + view
 * which employees have PINs set. Owner/admin only (HR excluded).
 *
 * Flow:
 *   1. Owner clicks "+ Generate kiosk token" → enters a label
 *      (e.g. "Kitchen entrance") → backend returns the opaque token
 *      string ONCE. Owner copies it into the mobile kiosk device.
 *   2. Owner sets a 4-digit PIN per employee from /admin/employees/[id].
 *   3. On the shared phone, kiosk app sends every request with
 *      Authorization: Bearer <token>, plus employee_id + pin.
 *
 * See backend/lib/payroll/kiosk.ex for the design rationale.
 */

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

type KioskToken = {
  id: number;
  label: string;
  active: boolean;
  last_used_at: string | null;
  created_at: string;
  token_preview: string;
  // Only present in the freshly-created response — list endpoint omits this.
  token?: string;
};

export default function KioskAdminPage() {
  const { me, loading } = useAuth();
  const router = useRouter();

  const isOwnerOrAdmin = me?.role === "owner" || me?.role === "admin";

  const [tokens, setTokens] = useState<KioskToken[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | "new" | null>(null);
  const [newLabel, setNewLabel] = useState("");
  // The plaintext token of the just-created kiosk — surfaced in a
  // modal so the admin can copy + paste it into the kiosk device.
  // Cleared when the modal is dismissed; we never re-fetch the
  // plaintext (only the first-8-char preview from the list endpoint).
  const [justCreated, setJustCreated] = useState<KioskToken | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!isOwnerOrAdmin) router.replace("/dashboard");
  }, [loading, isOwnerOrAdmin, router]);

  async function load() {
    try {
      const r = await api<{ data: KioskToken[] }>("/admin/kiosks");
      setTokens(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load kiosks");
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => {
    if (isOwnerOrAdmin) void load();
  }, [isOwnerOrAdmin]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const label = newLabel.trim();
    if (!label) {
      setErr("Give the kiosk a label (e.g. 'Kitchen entrance')");
      return;
    }
    setBusyId("new");
    try {
      const r = await api<{ data: KioskToken }>("/admin/kiosks", {
        method: "POST",
        body: { label },
      });
      setJustCreated(r.data);
      setShowNew(false);
      setNewLabel("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create kiosk");
    } finally {
      setBusyId(null);
    }
  }

  async function revoke(t: KioskToken) {
    if (!confirm(`Revoke "${t.label}"? The kiosk will stop working immediately.`)) return;
    setBusyId(t.id);
    try {
      await api(`/admin/kiosks/${t.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not revoke");
    } finally {
      setBusyId(null);
    }
  }

  if (loading || !isOwnerOrAdmin) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        Loading…
      </div>
    );
  }

  const activeTokens = tokens.filter((t) => t.active);
  const revokedTokens = tokens.filter((t) => !t.active);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Kiosk Mode"
        subtitle="One shared phone — whole team marks attendance. Generate a token per device + set a 4-digit PIN per employee on their profile."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          {activeTokens.length} active kiosk{activeTokens.length === 1 ? "" : "s"}
          {revokedTokens.length > 0 && (
            <span className="ml-2">· {revokedTokens.length} revoked</span>
          )}
        </div>
        {!showNew && (
          <button
            onClick={() => setShowNew(true)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            + Generate kiosk token
          </button>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {err}
        </div>
      )}

      {showNew && (
        <form
          onSubmit={create}
          className="rounded-2xl border-2 border-indigo-300 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-5 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
            New kiosk device
          </div>
          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Label
            </span>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Kitchen entrance"
              maxLength={80}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
              autoFocus
            />
            <span className="mt-0.5 block text-[10px] text-slate-500 dark:text-slate-400">
              Helps you recognise this kiosk later (e.g. &quot;Kitchen entrance&quot;,
              &quot;Office reception&quot;).
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowNew(false);
                setNewLabel("");
              }}
              className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
              disabled={busyId === "new"}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === "new"}
              className="rounded-lg bg-indigo-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              {busyId === "new" ? "Generating…" : "Generate"}
            </button>
          </div>
        </form>
      )}

      {/* One-time token reveal modal — admin must copy it now; we never
          show it again (only the first-8-char preview). */}
      {justCreated?.token && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-sm px-4"
          onClick={() => setJustCreated(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border-2 border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-base font-semibold text-emerald-700 dark:text-emerald-300">
              ✓ Kiosk &quot;{justCreated.label}&quot; created
            </div>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              Copy this token and paste it into the kiosk device&apos;s mobile app
              (Settings → Kiosk Mode → Paste token). <strong>You will not be able
              to see this token again</strong> — only the first 8 characters are
              shown in the list below. If you lose it, revoke this kiosk and
              generate a new one.
            </p>
            <div className="rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 font-mono text-xs break-all select-all">
              {justCreated.token}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(justCreated.token || "");
                }}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Copy to clipboard
              </button>
              <button
                onClick={() => setJustCreated(null)}
                className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-400"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {loadingList ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : tokens.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No kiosk devices set up yet. Click &quot;+ Generate kiosk token&quot;
          above to create one.
        </div>
      ) : (
        <div className="space-y-2">
          {tokens.map((t) => (
            <div
              key={t.id}
              className={`rounded-xl border p-4 ${
                t.active
                  ? "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 opacity-60"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      📱 {t.label}
                    </h3>
                    {!t.active && (
                      <span className="rounded-full bg-rose-100 dark:bg-rose-950/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                        revoked
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{t.token_preview}</span>
                    <span>·</span>
                    <span>Created {new Date(t.created_at).toLocaleDateString()}</span>
                    {t.last_used_at && (
                      <>
                        <span>·</span>
                        <span>
                          Last used{" "}
                          {new Date(t.last_used_at).toLocaleString(undefined, {
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                {t.active && (
                  <button
                    onClick={() => revoke(t)}
                    disabled={busyId === t.id}
                    className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50 whitespace-nowrap"
                  >
                    {busyId === t.id ? "Revoking…" : "Revoke"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 p-4 text-xs text-slate-600 dark:text-slate-400 space-y-2">
        <div className="font-semibold text-slate-700 dark:text-slate-300">
          How Kiosk Mode works
        </div>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Generate a token here for each shared phone you&apos;ll set up.</li>
          <li>
            Open <Link href="/admin/employees" className="text-indigo-600 dark:text-indigo-400 hover:underline">Employees</Link>{" "}
            → tap an employee → set their 4-digit PIN.
          </li>
          <li>
            On the shared phone, open the app → Settings → Kiosk Mode → paste
            the token. The phone now shows a roster of all employees.
          </li>
          <li>
            Employees tap their name → enter PIN → take selfie →
            attendance marked. Same downstream logic as the individual app
            (late stamp, auto-shift detection, snapshot SMS, auto-checkout).
          </li>
        </ol>
      </div>
    </div>
  );
}
