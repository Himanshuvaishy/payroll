"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { api, type Holiday } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

export default function HolidaysAdminPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: Holiday[] }>(`/leave/holidays`);
      setHolidays(r.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function remove(h: Holiday) {
    if (
      !(await confirm({
        title: `Remove "${h.name}"?`,
        body: `On ${formatIndianDate(h.date)}. Employees will be able to check in on this day again.`,
        tone: "danger",
      }))
    )
      return;
    setBusyId(h.id);
    try {
      await api(`/leave/holidays/${h.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      await alert({
        title: "Delete failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyId(null);
    }
  }

  if (!me) return null;
  if (!isAdmin) {
    return (
      <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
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
      <PageHeader
        title="Holidays"
        subtitle="Days marked here are treated exactly like Sundays — check-in / check-out is disabled, leave-day counts skip these dates, and the day is paid (no salary deduction)."
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex items-center gap-2">
          <Link
            href="/admin/attendance"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            Daily attendance
          </Link>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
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

      {/* Weekly off configuration — separate from the holiday list
          because these are RECURRING (every Sunday vs a specific date).
          Stored on the company row, default [7] (Sunday only). */}
      <WeeklyOffSection />

      {loading ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Upcoming
          </h2>
          <SkeletonRows rows={4} />
        </section>
      ) : (
      <>
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Upcoming ({upcoming.length})
        </h2>
        {upcoming.length === 0 ? (
          <p className="text-[13px] text-slate-600 dark:text-slate-400">No upcoming holidays.</p>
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
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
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
      </>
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
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 ${
        muted ? "bg-slate-50 dark:bg-slate-900 opacity-80" : "bg-white dark:bg-slate-900"
      }`}
    >
      <div>
        <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">{h.name}</div>
        <div className="text-xs text-slate-500 font-mono">{formatIndianDate(h.date)}</div>
      </div>
      <div className="flex items-center gap-3 text-xs">
        <button
          disabled={busy}
          onClick={onEdit}
          className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          disabled={busy}
          onClick={onRemove}
          className="text-rose-700 dark:text-rose-300 hover:text-rose-800 disabled:opacity-50"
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
      className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 md:grid-cols-3"
    >
      <label className="block md:col-span-2">
        <span className="text-xs text-slate-500">
          Name <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Diwali / Republic Day / Annual closure"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-500">
          Date <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
          type="date"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-end gap-2">
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Add holiday"}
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
  const { alert } = useDialog();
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
      await alert({
        title: "Save failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[13px]"
        />
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[13px] font-mono"
        />
      </div>
      <div className="mt-2 flex justify-end gap-3 text-xs">
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={saving || busy}
          onClick={save}
          className="rounded-lg bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </li>
  );
}

// Day labels indexed by ISO weekday (1=Mon..7=Sun). Position 0 is
// unused so the array index matches the API contract directly —
// `WEEKDAYS[Date.getDay() ? Date.getDay() : 7]` etc.
const WEEKDAYS: { iso: number; short: string; long: string }[] = [
  { iso: 1, short: "Mon", long: "Monday" },
  { iso: 2, short: "Tue", long: "Tuesday" },
  { iso: 3, short: "Wed", long: "Wednesday" },
  { iso: 4, short: "Thu", long: "Thursday" },
  { iso: 5, short: "Fri", long: "Friday" },
  { iso: 6, short: "Sat", long: "Saturday" },
  { iso: 7, short: "Sun", long: "Sunday" },
];

function WeeklyOffSection() {
  const [selected, setSelected] = useState<number[] | null>(null);
  const [initial, setInitial] = useState<number[]>([7]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const r = await api<{ data: { weekly_off_days?: number[] } }>(`/company`);
        const days = r.data.weekly_off_days ?? [7];
        setSelected(days);
        setInitial(days);
      } catch {
        setSelected([7]);
      }
    })();
  }, []);

  const dirty =
    selected !== null &&
    (selected.length !== initial.length ||
      selected.some((d) => !initial.includes(d)) ||
      initial.some((d) => !selected.includes(d)));

  function toggle(iso: number) {
    setSavedMsg(null);
    setSelected((cur) => {
      if (!cur) return [iso];
      return cur.includes(iso) ? cur.filter((d) => d !== iso) : [...cur, iso].sort();
    });
  }

  async function save() {
    if (!selected) return;
    if (selected.length === 0) {
      setErr("Pick at least one weekly off day. (Most teams have Sunday off.)");
      return;
    }
    setSaving(true);
    setErr(null);
    setSavedMsg(null);
    try {
      const r = await api<{ data: { weekly_off_days?: number[] } }>(`/company`, {
        method: "PATCH",
        body: { weekly_off_days: selected },
      });
      const days = r.data.weekly_off_days ?? [7];
      setInitial(days);
      setSelected(days);
      setSavedMsg("Saved. Working-day math + snapshots will use the new days from now on.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (selected === null) {
    return (
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Weekly off days</h2>
        <SkeletonRows rows={2} className="mt-3" />
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Weekly off days</h2>
        <p className="mt-1 text-xs text-slate-500">
          Days of the week that are non-working for the entire company. These are treated
          exactly like a declared holiday — no check-in expected, no SMS, no absent
          mark, no salary deduction. Default is Sunday only.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {WEEKDAYS.map((day) => {
          const on = selected.includes(day.iso);
          return (
            <button
              key={day.iso}
              type="button"
              onClick={() => toggle(day.iso)}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                on
                  ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200"
                  : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              }`}
              title={day.long}
            >
              {day.short}
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {selected.length === 0
            ? "Pick at least one day."
            : selected.length === 7
              ? "All days off — this is not allowed."
              : `${selected.length} day(s) off per week: ${selected
                  .map((iso) => WEEKDAYS.find((d) => d.iso === iso)?.long)
                  .join(", ")}`}
        </p>
        <button
          disabled={saving || !dirty}
          onClick={save}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>

      {err && (
        <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}
      {savedMsg && (
        <div className="mt-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}
    </section>
  );
}
