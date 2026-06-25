"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus } from "lucide-react";
import { api, type FinanceContact } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

export default function FinanceContactsPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [contacts, setContacts] = useState<FinanceContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: FinanceContact[] }>(`/finance-contacts`);
      setContacts(r.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function toggleActive(c: FinanceContact) {
    setBusyId(c.id);
    try {
      await api(`/finance-contacts/${c.id}`, {
        method: "PATCH",
        body: { active: !c.active },
      });
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(c: FinanceContact) {
    if (
      !(await confirm({
        title: `Remove "${c.name}" from finance contacts?`,
        tone: "danger",
        confirmLabel: "Remove",
      }))
    )
      return;
    setBusyId(c.id);
    try {
      await api(`/finance-contacts/${c.id}`, { method: "DELETE" });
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
        title="Finance contacts"
        subtitle="People on your accounts team. Whenever you approve a reimbursement, every active contact here gets a WhatsApp / SMS with the claim details so they can pay externally and reply once done."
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
          {showNew ? "Cancel" : (<><Plus className="h-4 w-4" strokeWidth={2} />Add contact</>)}
        </button>
      </div>

      {showNew && (
        <NewContactForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : contacts.length === 0 ? (
          <p className="text-[13px] text-slate-500">
            No finance contacts yet. Add at least one so approved claims auto-forward.
          </p>
        ) : (
          <>
            {/* Desktop ≥md: table */}
            <div className="hidden md:block overflow-x-auto -mx-4 px-4">
              <table className="w-full text-[13px]">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Phone</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {contacts.map((c) =>
                    editing === c.id ? (
                      <EditRow
                        key={c.id}
                        contact={c}
                        busy={busyId === c.id}
                        onCancel={() => setEditing(null)}
                        onSaved={async () => {
                          setEditing(null);
                          await load();
                        }}
                      />
                    ) : (
                      <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{c.name}</td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-600 dark:text-slate-300">
                          {c.phone}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                              c.active
                                ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            {c.active ? "Active" : "Disabled"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            disabled={busyId === c.id}
                            onClick={() => setEditing(c.id)}
                            className="mr-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                          >
                            Edit
                          </button>
                          <button
                            disabled={busyId === c.id}
                            onClick={() => toggleActive(c)}
                            className="mr-3 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
                          >
                            {c.active ? "Disable" : "Enable"}
                          </button>
                          <button
                            disabled={busyId === c.id}
                            onClick={() => remove(c)}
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
              {contacts.map((c) => (
                <li
                  key={c.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                >
                  {editing === c.id ? (
                    <EditCard
                      contact={c}
                      busy={busyId === c.id}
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
                          <div className="font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                          <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                            {c.phone}
                          </div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                            c.active
                              ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {c.active ? "Active" : "Disabled"}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap justify-end gap-3 text-xs font-medium">
                        <button
                          disabled={busyId === c.id}
                          onClick={() => setEditing(c.id)}
                          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          disabled={busyId === c.id}
                          onClick={() => toggleActive(c)}
                          className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 disabled:opacity-50"
                        >
                          {c.active ? "Disable" : "Enable"}
                        </button>
                        <button
                          disabled={busyId === c.id}
                          onClick={() => remove(c)}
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

function NewContactForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/finance-contacts", {
        method: "POST",
        body: { name, phone },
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
          placeholder="e.g. Arbaz Sheikh"
          className={inputCls + " mt-1"}
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
          WhatsApp / SMS number <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
          placeholder="+91 98765 43210"
          className={inputCls + " mt-1 font-mono"}
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Include the country code (e.g. +91 for India). Each approved reimbursement will be sent to every active contact.
        </p>
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Add contact"}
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
  contact,
  busy,
  onCancel,
  onSaved,
}: {
  contact: FinanceContact;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { alert } = useDialog();
  const [name, setName] = useState(contact.name);
  const [phone, setPhone] = useState(contact.phone);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/finance-contacts/${contact.id}`, {
        method: "PATCH",
        body: { name, phone },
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
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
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
  contact,
  busy,
  onCancel,
  onSaved,
}: {
  contact: FinanceContact;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { alert } = useDialog();
  const [name, setName] = useState(contact.name);
  const [phone, setPhone] = useState(contact.phone);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/finance-contacts/${contact.id}`, {
        method: "PATCH",
        body: { name, phone },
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
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
        placeholder="Phone"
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
