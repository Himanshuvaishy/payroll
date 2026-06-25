"use client";

/**
 * /admin/devices — owner manages "kiosk device" users.
 *
 * Each device is a user with kiosk_mode = true. They log in via OTP
 * on the device's phone number and land on /kiosk-mode (full-screen
 * team-checkin grid), NOT the owner dashboard.
 *
 * From this page the owner can:
 *   - See all current kiosk devices in their company
 *   - Create a new device (provides phone + name)
 *   - Revoke an existing device (toggles kiosk_mode = false)
 *
 * Backend: PayrollWeb.AdminDeviceController.
 */

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Smartphone, Plus, Check } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

type Device = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  kiosk_mode: boolean;
  created_at: string;
};

export default function DevicesPage() {
  const { me, loading } = useAuth();
  const { confirm } = useDialog();
  const router = useRouter();
  const isOwnerOrAdmin = me?.role === "owner" || me?.role === "admin";

  const [devices, setDevices] = useState<Device[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<number | "new" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [createdMsg, setCreatedMsg] = useState<string | null>(null);

  // Edit-in-place state. We track the currently-editing device id +
  // its draft name. Only one row can be in edit mode at a time —
  // clicking Edit on a different row swaps the focus.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");

  // Current host + protocol — used in the "How it works" panel so the
  // login URL matches whichever environment the admin is on (prod →
  // payroll.amigo.gg/login, staging → staging.payroll.amigo.gg/login).
  // Computed in useEffect to avoid SSR hydration mismatches.
  const [loginUrl, setLoginUrl] = useState("payroll.amigo.gg/login");
  useEffect(() => {
    if (typeof window !== "undefined") {
      setLoginUrl(`${window.location.host}/login`);
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!isOwnerOrAdmin) router.replace("/dashboard");
  }, [loading, isOwnerOrAdmin, router]);

  async function load() {
    setListLoading(true);
    try {
      const r = await api<{ data: Device[] }>("/admin/devices");
      setDevices(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load devices");
    } finally {
      setListLoading(false);
    }
  }

  useEffect(() => {
    if (isOwnerOrAdmin) void load();
  }, [isOwnerOrAdmin]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setCreatedMsg(null);
    if (!name.trim() || !phone.trim()) {
      setErr("Name and phone are required");
      return;
    }
    setBusy("new");
    try {
      const r = await api<{ data: Device; existing: boolean }>(
        "/admin/devices",
        { method: "POST", body: { name: name.trim(), phone: phone.trim() } },
      );
      setCreatedMsg(
        r.existing
          ? `Existing user ${r.data.name} (${r.data.phone}) promoted to kiosk device.`
          : `Created new device ${r.data.name} (${r.data.phone}). They can now log in via OTP on that phone.`,
      );
      setName("");
      setPhone("");
      setShowNew(false);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create device");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(d: Device) {
    if (
      !(await confirm({
        title: `Revoke "${d.name}" as kiosk device?`,
        body: "They'll no longer be able to use the kiosk screen, but their user account stays.",
        tone: "danger",
      }))
    )
      return;
    setBusy(d.id);
    try {
      await api(`/admin/devices/${d.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not revoke");
    } finally {
      setBusy(null);
    }
  }

  function startEdit(d: Device) {
    setEditingId(d.id);
    setEditName(d.name);
    setErr(null);
    setCreatedMsg(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setEditName("");
  }

  async function saveEdit(d: Device) {
    const trimmed = editName.trim();
    if (!trimmed) {
      setErr("Device name can't be empty");
      return;
    }
    if (trimmed === d.name) {
      // No actual change — just close the editor.
      cancelEdit();
      return;
    }
    setBusy(d.id);
    setErr(null);
    try {
      await api(`/admin/devices/${d.id}/kiosk-mode`, {
        method: "PUT",
        body: { name: trimmed, enabled: true },
      });
      cancelEdit();
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not rename device");
    } finally {
      setBusy(null);
    }
  }

  if (loading || !isOwnerOrAdmin) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        Loading…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kiosk devices"
        subtitle="Dedicated phones that show only the team-check-in screen. Each device logs in via OTP on its own phone number, then lands on a full-screen attendance grid. No admin sidebar, no other features — just attendance."
      />

      <div className="flex items-center justify-between gap-3">
        <div className="text-xs text-slate-500">
          {devices.length} active device{devices.length === 1 ? "" : "s"}
        </div>
        {!showNew && (
          <button
            onClick={() => {
              setShowNew(true);
              setCreatedMsg(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            Add kiosk device
          </button>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {createdMsg && (
        <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
          {createdMsg}
        </div>
      )}

      {showNew && (
        <form
          onSubmit={create}
          className="rounded-xl border border-indigo-300 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            New kiosk device
          </div>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Device label
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kitchen entrance phone"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
              autoFocus
            />
            <span className="mt-0.5 block text-[10px] text-slate-500">
              How you&apos;ll recognise this device in this list (e.g.
              &quot;Kitchen entrance&quot;, &quot;Office reception&quot;).
            </span>
          </label>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Device phone number
            </span>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91-7355059591"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
            />
            <span className="mt-0.5 block text-[10px] text-slate-500">
              The SIM number on the kiosk phone. This is where the OTP
              will be sent when the device logs in.
            </span>
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowNew(false);
                setName("");
                setPhone("");
              }}
              className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
              disabled={busy === "new"}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy === "new"}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {busy === "new" ? "Creating…" : "Create device"}
            </button>
          </div>
        </form>
      )}

      {listLoading ? (
        <SkeletonRows rows={4} />
      ) : devices.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-[13px] text-slate-500">
          No kiosk devices yet. Click &quot;Add kiosk device&quot; to create
          one.
        </div>
      ) : (
        <div className="space-y-2">
          {devices.map((d) => {
            const isEditing = editingId === d.id;
            return (
              <div
                key={d.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
              >
                {isEditing ? (
                  // Inline rename mode — replaces the name row with an
                  // input + Save / Cancel. Phone + created date stay
                  // visible underneath so the admin still knows which
                  // device they're editing. Submit on Enter, escape
                  // to cancel — same keyboard affordances as a
                  // standard list-row inline edit.
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveEdit(d);
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          cancelEdit();
                        }
                      }}
                      autoFocus
                      placeholder="Device label"
                      className="w-full rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-semibold focus:border-indigo-500 focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="font-mono">{d.phone || "—"}</span>
                        <span>·</span>
                        <span>Added {new Date(d.created_at).toLocaleDateString()}</span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={cancelEdit}
                          disabled={busy === d.id}
                          className="text-xs text-slate-500 dark:text-slate-400 hover:underline disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => void saveEdit(d)}
                          disabled={busy === d.id || !editName.trim()}
                          className="rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1 text-xs font-medium text-white"
                        >
                          {busy === d.id ? "Saving…" : "Save"}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="inline-flex max-w-full items-center gap-1.5 text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                        <Smartphone className="h-4 w-4 shrink-0 text-slate-400" strokeWidth={2} />
                        <span className="truncate">{d.name}</span>
                      </h3>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="font-mono">{d.phone || "—"}</span>
                        <span>·</span>
                        <span>Added {new Date(d.created_at).toLocaleDateString()}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 whitespace-nowrap">
                      <button
                        onClick={() => startEdit(d)}
                        disabled={busy === d.id}
                        className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <button
                        onClick={() => revoke(d)}
                        disabled={busy === d.id}
                        className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                      >
                        {busy === d.id ? "Revoking…" : "Revoke"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-xs text-slate-600 dark:text-slate-400 space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          How it works
        </div>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Create a device here (give it a label + the phone&apos;s number).</li>
          <li>On the shared phone, go to {" "}
            <span className="font-mono text-indigo-600 dark:text-indigo-400">{loginUrl}</span> →
            sign in via OTP using that phone number.</li>
          <li>Device lands on the full-screen team-checkin grid (no
            sidebar, no other menus — just attendance).</li>
          <li>Each employee taps their name → takes a selfie → GPS
            captured → attendance marked. Same downstream behaviour
            as the per-user app (late stamp, auto-shift, snapshot SMS,
            auto-checkout).</li>
        </ol>
      </div>
    </div>
  );
}
