"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { api, type ReimbursementType } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

export default function ReimbursementTypesPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [types, setTypes] = useState<ReimbursementType[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: ReimbursementType[] }>(`/reimbursement-types`);
      setTypes(r.data);
    } finally {
      setLoading(false);
    }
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
      await alert(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(t: ReimbursementType) {
    if (
      !(await confirm({
        title: `Delete "${t.name}"?`,
        body: "Existing claims using it will keep working but new claims won't show this type.",
        tone: "danger",
      }))
    )
      return;
    setBusyId(t.id);
    try {
      await api(`/reimbursement-types/${t.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  if (!me) return null;
  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
        Admin access only.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reimbursement types"
        subtitle="Categories employees can pick when filing a claim. Disable a type to hide it from the dropdown without losing past data."
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link
          href="/reimbursements"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          Back to claims
        </Link>
        <button
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
        >
          {showNew ? "Cancel" : (<><Plus className="h-4 w-4" strokeWidth={2} />New type</>)}
        </button>
      </div>

      {showNew && (
        <NewTypeForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : types.length === 0 ? (
          <p className="text-[13px] text-slate-500">No types yet.</p>
        ) : (
          <>
            {/* Desktop ≥md: table */}
            <div className="hidden md:block overflow-x-auto -mx-4 px-4">
              <table className="w-full min-w-[560px] text-[13px]">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Code</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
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
                      <tr key={t.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{t.name}</td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-500">{t.code}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                              t.active
                                ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            {t.active ? "Active" : "Disabled"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            disabled={busyId === t.id}
                            onClick={() => setEditing(t.id)}
                            className="mr-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                          >
                            Edit
                          </button>
                          <button
                            disabled={busyId === t.id}
                            onClick={() => toggleActive(t)}
                            className="mr-3 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
                          >
                            {t.active ? "Disable" : "Enable"}
                          </button>
                          <button
                            disabled={busyId === t.id}
                            onClick={() => remove(t)}
                            className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-500 disabled:opacity-50"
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

            {/* Mobile <md: card list */}
            <ul className="md:hidden space-y-2">
              {types.map((t) => (
                <li
                  key={t.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                >
                  {editing === t.id ? (
                    <EditCard
                      type={t}
                      busy={busyId === t.id}
                      onCancel={() => setEditing(null)}
                      onSaved={async () => {
                        setEditing(null);
                        await load();
                      }}
                    />
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{t.name}</div>
                          <div className="text-xs font-mono text-slate-500">{t.code}</div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                            t.active
                              ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {t.active ? "Active" : "Disabled"}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap justify-end gap-3 text-xs font-medium">
                        <button
                          disabled={busyId === t.id}
                          onClick={() => setEditing(t.id)}
                          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          disabled={busyId === t.id}
                          onClick={() => toggleActive(t)}
                          className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
                        >
                          {t.active ? "Disable" : "Enable"}
                        </button>
                        <button
                          disabled={busyId === t.id}
                          onClick={() => remove(t)}
                          className="text-rose-600 dark:text-rose-400 hover:text-rose-500 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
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
      className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 md:grid-cols-3"
    >
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Name <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Training & Development"
          className={inputCls + " mt-1"}
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Code</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="auto from name"
          className={inputCls + " mt-1"}
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Codes are auto-normalized (lowercase, underscores). Must be unique per company.
        </p>
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Create type"}
        </button>
      </div>
      {err && (
        <div className="md:col-span-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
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
  const { alert } = useDialog();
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
      await alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-indigo-50/50 dark:bg-indigo-950/20">
      <td className="px-3 py-2 pr-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2 pr-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
        />
      </td>
      <td className="px-3 py-2 text-xs text-slate-500">—</td>
      <td className="px-3 py-2 text-right whitespace-nowrap">
        <button
          disabled={saving || busy}
          onClick={save}
          className="mr-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Cancel
        </button>
      </td>
    </tr>
  );
}

function EditCard({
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
  const { alert } = useDialog();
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
      await alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
        placeholder="Name"
      />
      <input
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
        placeholder="Code"
      />
      <div className="flex justify-end gap-3 text-xs font-medium">
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={saving || busy}
          onClick={save}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
