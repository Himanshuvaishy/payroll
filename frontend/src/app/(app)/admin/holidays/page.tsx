"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { api, type Holiday } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";

export default function HolidaysAdminPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    const r = await api<{ data: Holiday[] }>(`/leave/holidays`);
    setHolidays(r.data);
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function remove(h: Holiday) {
    if (!confirm(`Remove "${h.name}" on ${formatIndianDate(h.date)}? Employees will be able to check in on this day again.`)) return;
    setBusyId(h.id);
    try {
      await api(`/leave/holidays/${h.id}`, { method: "DELETE" });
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
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
        Admin access only.
      </div>
    );
  }

  // Group holidays into upcoming / past so the admin always sees the
  // ones that still affect attendance at the top.
  const todayIso = (() => {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  })();
  const upcoming = holidays.filter((h) => h.date >= todayIso);
  const past = holidays.filter((h) => h.date < todayIso);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Holidays</h1>
          <p className="mt-1 text-xs text-slate-600">
            Days marked here are treated exactly like Sundays — check-in / check-out is disabled, leave-day counts skip these dates, and the day is paid (no salary deduction).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/admin/attendance"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ← Daily attendance
          </Link>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showNew ? "Cancel" : "Add holiday"}
          </button>
        </div>
      </div>

      {showNew && (
        <NewHolidayForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-800">
          Upcoming ({upcoming.length})
        </h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-slate-600">No upcoming holidays.</p>
        ) : (
          <ul className="space-y-2">
            {upcoming.map((h) =>
              editing === h.id ? (
                <EditCard
                  key={h.id}
                  holiday={h}
                  busy={busyId === h.id}
                  onCancel={() => setEditing(null)}
                  onSaved={async () => {
                    setEditing(null);
                    await load();
                  }}
                />
              ) : (
                <HolidayRow
                  key={h.id}
                  h={h}
                  busy={busyId === h.id}
                  onEdit={() => setEditing(h.id)}
                  onRemove={() => remove(h)}
                />
              )
            )}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-800">
            Past ({past.length})
          </h2>
          <ul className="space-y-2">
            {past.map((h) => (
              <HolidayRow
                key={h.id}
                h={h}
                busy={busyId === h.id}
                onEdit={() => setEditing(h.id)}
                onRemove={() => remove(h)}
                muted
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function HolidayRow({
  h,
  busy,
  onEdit,
  onRemove,
  muted,
}: {
  h: Holiday;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
  muted?: boolean;
}) {
  return (
    <li
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 ${
        muted ? "bg-slate-50 opacity-80" : "bg-white"
      }`}
    >
      <div>
        <div className="font-semibold text-base text-slate-800">{h.name}</div>
        <div className="text-sm text-slate-600 font-mono">{formatIndianDate(h.date)}</div>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <button
          disabled={busy}
          onClick={onEdit}
          className="text-slate-700 hover:text-slate-900 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          disabled={busy}
          onClick={onRemove}
          className="text-rose-700 hover:text-rose-800 disabled:opacity-50"
        >
          Remove
        </button>
      </div>
    </li>
  );
}

function NewHolidayForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/leave/holidays", { method: "POST", body: { name, date } });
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
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 md:grid-cols-3"
    >
      <label className="block md:col-span-2">
        <span className="text-xs text-slate-600">
          Name <span className="text-rose-600">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Diwali / Republic Day / Annual closure"
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-600">
          Date <span className="text-rose-600">*</span>
        </span>
        <input
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
          type="date"
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-end gap-2">
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Add holiday"}
        </button>
      </div>
      {err && (
        <div className="md:col-span-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {err}
        </div>
      )}
    </form>
  );
}

function EditCard({
  holiday,
  busy,
  onCancel,
  onSaved,
}: {
  holiday: Holiday;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(holiday.name);
  const [date, setDate] = useState(holiday.date);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/leave/holidays/${holiday.id}`, {
        method: "PATCH",
        body: { name, date },
      });
      onSaved();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="rounded-lg border border-indigo-200 bg-indigo-50/30 p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="sm:col-span-2 rounded border border-slate-300 bg-white px-2 py-1 text-sm"
        />
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2 py-1 text-sm font-mono"
        />
      </div>
      <div className="mt-2 flex justify-end gap-3 text-xs">
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-slate-600 hover:text-slate-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={saving || busy}
          onClick={save}
          className="rounded bg-indigo-500 px-3 py-1 font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </li>
  );
}
