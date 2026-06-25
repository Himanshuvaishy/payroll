"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock, Plus, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

type Shift = {
  id: number;
  code: string;
  name: string;
  emoji: string | null;
  start_time: string;
  late_after_time: string;
  end_time: string;
  sort_order: number;
  active: boolean;
};

export default function ShiftsAdminPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | "new" | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: Shift[] }>("/shifts");
      setShifts(r.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!me) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function remove(s: Shift) {
    if (
      !(await confirm({
        title: `Delete shift "${s.name}"?`,
        body: "Blocked if any active employee is still assigned to this shift — reassign them first.",
        tone: "danger",
      }))
    )
      return;
    setBusyId(s.id);
    try {
      await api(`/shifts/${s.id}`, { method: "DELETE" });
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
      <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
        Admin access only.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shifts"
        subtitle={
          <>
            Attendance windows for each working group — start time, late-after cutoff, end time. These drive the late-check-in flag on Daily Attendance. <strong>Not the same as Teams</strong> (those are org groupings for grouping employees, e.g. Kitchen / Tech / HR).
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex items-center gap-2">
          <Link
            href="/admin/teams"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Users className="h-4 w-4" strokeWidth={2} />
            Teams
          </Link>
          <Link
            href="/admin/attendance"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            Daily attendance
          </Link>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            {showNew ? (
              "Cancel"
            ) : (
              <>
                <Plus className="h-4 w-4" strokeWidth={2} />
                New shift
              </>
            )}
          </button>
        </div>
      </div>

      {showNew && (
        <NewShiftForm
          busy={busyId === "new"}
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
          setBusy={(v) => setBusyId(v ? "new" : null)}
        />
      )}

      {loading ? (
        <SkeletonRows rows={4} />
      ) : shifts.length === 0 ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-[13px] text-slate-500">
          No shifts yet. Create your first one to enable check-in/out.
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {shifts.map((s) =>
            editing === s.id ? (
              <EditCard
                key={s.id}
                shift={s}
                busy={busyId === s.id}
                onCancel={() => setEditing(null)}
                onSaved={async () => {
                  setEditing(null);
                  await load();
                }}
                setBusy={(v) => setBusyId(v ? s.id : null)}
              />
            ) : (
              <ShiftCard
                key={s.id}
                s={s}
                busy={busyId === s.id}
                onEdit={() => setEditing(s.id)}
                onRemove={() => remove(s)}
              />
            )
          )}
        </section>
      )}
    </div>
  );
}

function ShiftCard({
  s,
  busy,
  onEdit,
  onRemove,
}: {
  s: Shift;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          {s.emoji ? (
            <span className="text-base leading-6">{s.emoji}</span>
          ) : (
            <Clock className="mt-1 h-4 w-4 text-slate-400" strokeWidth={2} />
          )}
          <div>
            <div className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
              {s.name}
            </div>
            <div className="mt-0.5 font-mono text-xs text-slate-500">{s.code}</div>
          </div>
        </div>
        <span
          className={`rounded-md px-2 py-0.5 text-xs font-medium ${
            s.active
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
          }`}
        >
          {s.active ? "Active" : "Inactive"}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Field label="Start" value={s.start_time} />
        <Field label="Late after" value={s.late_after_time} tone="amber" />
        <Field label="End" value={s.end_time} />
      </div>
      <div className="mt-3 flex items-center justify-end gap-3 text-xs">
        <button
          disabled={busy}
          onClick={onEdit}
          className="font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          disabled={busy}
          onClick={onRemove}
          className="font-medium text-rose-700 dark:text-rose-300 hover:text-rose-800 disabled:opacity-50"
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "amber";
}) {
  const palette =
    tone === "amber"
      ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
      : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-700 dark:text-slate-300";
  return (
    <div className={`rounded-lg border ${palette} px-2 py-1`}>
      <div className="text-[10px] font-medium uppercase tracking-wide opacity-80">{label}</div>
      <div className="font-mono text-xs">{value || "—"}</div>
    </div>
  );
}

function NewShiftForm({
  busy,
  setBusy,
  onCreated,
}: {
  busy: boolean;
  setBusy: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("👥");
  const [startTime, setStartTime] = useState("09:00");
  const [lateAfter, setLateAfter] = useState("09:15");
  const [endTime, setEndTime] = useState("18:00");
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/shifts", {
        method: "POST",
        body: {
          code: code.trim(),
          name: name.trim(),
          emoji,
          start_time: startTime,
          late_after_time: lateAfter,
          end_time: endTime,
        },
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
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-slate-500">
            Display name <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="Kitchen AM"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs text-slate-500">
            Code <span className="text-rose-600 dark:text-rose-400">*</span>{" "}
            <span className="text-[10px] text-slate-400">(unique slug)</span>
          </span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            placeholder="kitchen_am"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs text-slate-500">Emoji</span>
          <input
            value={emoji}
            onChange={(e) => setEmoji(e.target.value)}
            maxLength={4}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <div />
        <label className="block">
          <span className="text-xs text-slate-500">
            Start <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs text-slate-500">
            Late after <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="time"
            value={lateAfter}
            onChange={(e) => setLateAfter(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs text-slate-500">
            End <span className="text-rose-600 dark:text-rose-400">*</span>
          </span>
          <input
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            required
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
        </label>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Late-after is the cutoff — anyone checking in after this time is flagged
          for admin review.
        </p>
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Create shift"}
        </button>
      </div>
      {err && (
        <div className="mt-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}
    </form>
  );
}

function EditCard({
  shift,
  busy,
  setBusy,
  onCancel,
  onSaved,
}: {
  shift: Shift;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { alert } = useDialog();
  const [name, setName] = useState(shift.name);
  const [emoji, setEmoji] = useState(shift.emoji || "");
  const [startTime, setStartTime] = useState(shift.start_time);
  const [lateAfter, setLateAfter] = useState(shift.late_after_time);
  const [endTime, setEndTime] = useState(shift.end_time);

  async function save() {
    setBusy(true);
    try {
      await api(`/shifts/${shift.id}`, {
        method: "PATCH",
        body: {
          name,
          emoji,
          start_time: startTime,
          late_after_time: lateAfter,
          end_time: endTime,
        },
      });
      onSaved();
    } catch (e) {
      await alert({
        title: "Save failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-indigo-300 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
      {/* Prominent header so the owner can never confuse which card
          is being edited — name + emoji + code, big enough to read. */}
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-indigo-200 dark:border-indigo-800/60 pb-2">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">
            Editing shift
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            {shift.emoji ? (
              <span className="text-base leading-5">{shift.emoji}</span>
            ) : (
              <Clock className="h-4 w-4 text-slate-400" strokeWidth={2} />
            )}
            <h3 className="truncate text-[13px] font-semibold text-indigo-900 dark:text-indigo-100">
              {shift.name}
            </h3>
            <span className="ml-1 rounded bg-indigo-100 dark:bg-indigo-900/50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700 dark:text-indigo-300">
              {shift.code}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Shift name
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Kitchen AM"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Emoji
          </span>
          <input
            value={emoji}
            onChange={(e) => setEmoji(e.target.value)}
            maxLength={4}
            placeholder="🌅"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Start time
          </span>
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
          <span className="mt-0.5 block text-[10px] text-slate-500">
            When the shift begins
          </span>
        </label>
        <label className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-400">
            Late after
          </span>
          <input
            type="time"
            value={lateAfter}
            onChange={(e) => setLateAfter(e.target.value)}
            className="mt-1 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
          <span className="mt-0.5 block text-[10px] text-amber-700 dark:text-amber-400">
            Anyone tapping in after this is marked Late
          </span>
        </label>
        <label className="block">
          <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            End time
          </span>
          <input
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
          />
          <span className="mt-0.5 block text-[10px] text-slate-500">
            When auto-checkout reminder fires
          </span>
        </label>
      </div>
      <div className="mt-4 flex justify-end gap-3 text-xs">
        <button
          disabled={busy}
          onClick={onCancel}
          className="font-medium text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={busy}
          onClick={save}
          className="rounded-lg bg-indigo-600 px-4 py-1.5 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
