"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { api, type ReimbursementType } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function ReimbursementTypesPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [types, setTypes] = useState<ReimbursementType[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    const r = await api<{ data: ReimbursementType[] }>(`/reimbursement-types`);
    setTypes(r.data);
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function toggleActive(t: ReimbursementType) {
    setBusyId(t.id);
    try {
      await api(`/reimbursement-types/${t.id}`, {
        method: "PATCH",
        body: { active: !t.active },
      });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(t: ReimbursementType) {
    if (!confirm(`Delete "${t.name}"? Existing claims using it will keep working but new claims won't show this type.`)) return;
    setBusyId(t.id);
    try {
      await api(`/reimbursement-types/${t.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  if (!me) return null;
  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-5 text-sm text-rose-700 dark:text-rose-300">
        Admin access only.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Reimbursement types
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Categories employees can pick when filing a claim. Disable a type to hide it from the dropdown without losing past data.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/reimbursements"
            className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            ← Back to claims
          </Link>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showNew ? "Cancel" : "New type"}
          </button>
        </div>
      </div>

      {showNew && (
        <NewTypeForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        {types.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">No types yet.</p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2">Name</th>
                  <th className="pb-2">Code</th>
                  <th className="pb-2">Status</th>
                  <th className="pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {types.map((t) =>
                  editing === t.id ? (
                    <EditRow
                      key={t.id}
                      type={t}
                      busy={busyId === t.id}
                      onCancel={() => setEditing(null)}
                      onSaved={async () => {
                        setEditing(null);
                        await load();
                      }}
                    />
                  ) : (
                    <tr key={t.id} className="border-b border-slate-200/50">
                      <td className="py-2 font-medium">{t.name}</td>
                      <td className="py-2 font-mono text-xs text-slate-600 dark:text-slate-400">{t.code}</td>
                      <td className="py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                            t.active
                              ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {t.active ? "active" : "disabled"}
                        </span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <button
                          disabled={busyId === t.id}
                          onClick={() => setEditing(t.id)}
                          className="mr-3 text-xs text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          disabled={busyId === t.id}
                          onClick={() => toggleActive(t)}
                          className="mr-3 text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 disabled:opacity-50"
                        >
                          {t.active ? "Disable" : "Enable"}
                        </button>
                        <button
                          disabled={busyId === t.id}
                          onClick={() => remove(t)}
                          className="text-xs text-rose-700 dark:text-rose-300 hover:text-rose-800 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function NewTypeForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/reimbursement-types", {
        method: "POST",
        body: { name, code: code || name },
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 md:grid-cols-3"
    >
      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">
          Name <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Training & Development"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Code</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="auto from name"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-between">
        <p className="text-[11px] text-slate-500">
          Codes are auto-normalized (lowercase, underscores). Must be unique per company.
        </p>
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Create type"}
        </button>
      </div>
      {err && (
        <div className="md:col-span-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}
    </form>
  );
}

function EditRow({
  type,
  busy,
  onCancel,
  onSaved,
}: {
  type: ReimbursementType;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(type.name);
  const [code, setCode] = useState(type.code);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/reimbursement-types/${type.id}`, {
        method: "PATCH",
        body: { name, code },
      });
      onSaved();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr className="border-b border-slate-200/50 bg-indigo-50/40">
      <td className="py-2 pr-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-sm"
        />
      </td>
      <td className="py-2 pr-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="w-full rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-sm font-mono"
        />
      </td>
      <td className="py-2 text-xs text-slate-500">—</td>
      <td className="py-2 text-right whitespace-nowrap">
        <button
          disabled={saving || busy}
          onClick={save}
          className="mr-3 rounded bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
        >
          Cancel
        </button>
      </td>
    </tr>
  );
}
