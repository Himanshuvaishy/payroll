"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";

type Status = "present" | "absent" | "half_day" | "pending_review" | "no_record";
type EditStatus = "present" | "absent" | "half_day";

type RollCallEntry = {
  employee_id: number;
  name: string | null;
  employee_code: string;
  shift: "morning" | "evening" | "tech" | "ops";
  status: Status;
  source: "log" | "leave" | "none";
  reason: string | null;
  leave_request_id: number | null;
  attendance_log_id: number | null;
  check_in_at: string | null;
  check_out_at: string | null;
  days: string | null;
  lop_days: string | null;
  check_in_selfie_url: string | null;
};

type Edit = { status: Status; reason: string };

type PendingReview = {
  id: number;
  employee_id: number;
  employee_name: string | null;
  employee_code: string;
  shift: string;
  check_in_at: string;
  work_date: string;
  late_reason: string;
  selfie_url: string | null;
  latitude: number | null;
  longitude: number | null;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

// Daily attendance cards are tight — show only the first word of the name
// (e.g. "Vinod Singh Koranga" → "Vinod") so the row stays on one line.
function firstName(full: string | null): string {
  if (!full) return "";
  return full.trim().split(/\s+/)[0] ?? "";
}

export default function DailyAttendancePage() {
  const [date, setDate] = useState(todayIso());
  const [entries, setEntries] = useState<RollCallEntry[]>([]);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingReview[]>([]);
  const [reviewing, setReviewing] = useState<number | null>(null);
  const [savingOne, setSavingOne] = useState<number | null>(null);
  // Rows the admin has explicitly interacted with (clicked a status button
  // or typed in the reason field). Only these get the per-row Save button.
  const [touched, setTouched] = useState<Set<number>>(new Set());

  async function loadPending() {
    try {
      const r = await api<{ data: PendingReview[] }>(
        "/admin/attendance/pending-reviews"
      );
      setPending(r.data);
    } catch {
      // ignore — non-critical
    }
  }

  async function decide(
    id: number,
    decision: "approved" | "half_day" | "absent"
  ) {
    setReviewing(id);
    try {
      await api(`/admin/attendance/logs/${id}/review`, {
        method: "POST",
        body: { decision },
      });
      setInfo(
        decision === "approved"
          ? "Approved — counted as a full day."
          : decision === "half_day"
            ? "Marked as half-day."
            : "Marked as absent."
      );
      await loadPending();
      await load(date);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Decision failed");
    } finally {
      setReviewing(null);
    }
  }

  async function load(d: string) {
    setLoading(true);
    setErr(null);
    setInfo(null);
    try {
      const r = await api<{ data: { date: string; entries: RollCallEntry[] } }>(
        `/admin/attendance/roll-call?date=${d}`
      );
      setEntries(r.data.entries);
      // Reset edits to mirror server state — but treat "no_record" as
      // Absent so the red button is pre-highlighted for anyone who
      // hasn't checked in. Admin can override to Present / Half before
      // saving; if they don't, hitting Save persists "absent".
      const initial: Record<number, Edit> = {};
      r.data.entries.forEach((e) => {
        const displayStatus: Status =
          e.status === "no_record" ? "absent" : e.status;
        initial[e.employee_id] = {
          status: displayStatus,
          reason: e.reason ?? "",
        };
      });
      setEdits(initial);
      // Clear the touched set — none of the rows have been interacted
      // with yet on this freshly-loaded page.
      setTouched(new Set());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(date);
    void loadPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  function setStatus(empId: number, status: Status) {
    setEdits((prev) => {
      const current = prev[empId];
      const original = entries.find((e) => e.employee_id === empId);
      // Toggle: clicking the already-active button reverts to the server's
      // original status (un-marks the change). "no_record" is shown as
      // Absent, so reverting also goes to Absent.
      const originalDisplay: Status =
        original?.status === "no_record" ? "absent" : (original?.status ?? "absent");
      const nextStatus =
        current?.status === status ? originalDisplay : status;
      return { ...prev, [empId]: { ...current, status: nextStatus } };
    });
    setTouched((prev) => {
      const next = new Set(prev);
      next.add(empId);
      return next;
    });
  }

  function setReason(empId: number, reason: string) {
    setEdits((prev) => ({ ...prev, [empId]: { ...prev[empId], reason } }));
    setTouched((prev) => {
      const next = new Set(prev);
      next.add(empId);
      return next;
    });
  }

  function markAllPresent() {
    setEdits((prev) => {
      const next = { ...prev };
      entries.forEach((e) => {
        next[e.employee_id] = { ...next[e.employee_id], status: "present" };
      });
      return next;
    });
  }

  // Only push entries that changed vs server
  const changed = useMemo(() => {
    return entries.filter((e) => {
      const ed = edits[e.employee_id];
      if (!ed) return false;
      return ed.status !== e.status || (ed.reason || "") !== (e.reason || "");
    });
  }, [entries, edits]);

  async function saveOne(empId: number) {
    const e = entries.find((x) => x.employee_id === empId);
    const ed = edits[empId];
    if (!e || !ed) return;

    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      await api("/admin/attendance/mark", {
        method: "POST",
        body: {
          date,
          entries: [
            {
              employee_id: empId,
              status: ed.status,
              reason: ed.reason || null,
            },
          ],
        },
      });
      setInfo(`Saved: ${e.name || e.employee_code}`);
      await load(date);
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingOne(null);
    }
  }

  async function save() {
    if (changed.length === 0) {
      setInfo("Nothing to save.");
      return;
    }
    setSaving(true);
    setErr(null);
    setInfo(null);
    try {
      const payload = {
        date,
        entries: changed.map((e) => ({
          employee_id: e.employee_id,
          status: edits[e.employee_id].status,
          reason: edits[e.employee_id].reason || null,
        })),
      };
      const r = await api<{ ok: boolean; saved: number; total: number }>(
        "/admin/attendance/mark",
        { method: "POST", body: payload }
      );
      setInfo(`Saved ${r.saved} of ${r.total} change(s).`);
      await load(date);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // Group by shift
  const morning = entries.filter((e) => e.shift === "morning");
  const evening = entries.filter((e) => e.shift === "evening");
  const tech = entries.filter((e) => e.shift === "tech");
  const ops = entries.filter((e) => e.shift === "ops");

  // Counters from current edits
  function countFor(group: RollCallEntry[]) {
    const cur = group.map((e) => edits[e.employee_id]?.status ?? e.status);
    return {
      total: group.length,
      present: cur.filter((s) => s === "present").length,
      absent: cur.filter((s) => s === "absent").length,
      half: cur.filter((s) => s === "half_day").length,
      notMarked: cur.filter((s) => s === "no_record" || s === "pending_review")
        .length,
    };
  }

  const mC = countFor(morning);
  const eC = countFor(evening);
  const tC = countFor(tech);
  const oC = countFor(ops);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Daily attendance</h1>
          <p className="mt-1 text-sm text-slate-600">
            Bird&rsquo;s-eye view of your teams.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="block">
            <span className="text-xs text-slate-600">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </label>
          <button
            onClick={() => setDate(todayIso())}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-400 hover:bg-slate-100"
          >
            Today
          </button>
        </div>
      </div>

      {/* Pending late check-in reviews */}
      {pending.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <h2 className="text-base font-semibold text-amber-700">
            ⚠ Late check-ins — needs your decision ({pending.length})
          </h2>
          <p className="mt-1 text-xs text-amber-800/70">
            These employees checked in after their shift window. Review the reason
            and decide: full day, half day, or absent.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {pending.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-slate-200 bg-white p-3"
              >
                <div className="flex gap-3">
                  {p.selfie_url ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={p.selfie_url}
                      alt="check-in selfie"
                      className="h-20 w-20 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="h-20 w-20 shrink-0 rounded-lg bg-slate-100" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {p.employee_name || p.employee_code}
                      </span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500">
                        {p.shift}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      Checked in{" "}
                      {new Date(p.check_in_at).toLocaleTimeString("en-IN", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}{" "}
                      · {new Date(p.work_date).toLocaleDateString("en-IN")}
                    </div>
                    <div className="mt-1 line-clamp-3 text-xs text-slate-400">
                      <span className="text-slate-500">Reason: </span>
                      {p.late_reason || "—"}
                    </div>
                    {p.latitude != null && p.longitude != null && (
                      <a
                        href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-block text-[11px] text-indigo-600 hover:underline"
                      >
                        📍 Map
                      </a>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  <button
                    onClick={() => decide(p.id, "approved")}
                    disabled={reviewing === p.id}
                    className="rounded-lg bg-emerald-100 px-2 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    ✓ Full day
                  </button>
                  <button
                    onClick={() => decide(p.id, "half_day")}
                    disabled={reviewing === p.id}
                    className="rounded-lg bg-amber-100 px-2 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-100 disabled:opacity-50"
                  >
                    ½ Half day
                  </button>
                  <button
                    onClick={() => decide(p.id, "absent")}
                    disabled={reviewing === p.id}
                    className="rounded-lg bg-rose-100 px-2 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    ✗ Absent
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Each shift = tile (header) + section (rows) in one connected
          column. On desktop they sit side-by-side in 4 columns. */}

      {info && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          {info}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {err}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-600">Loading…</div>
      ) : (
        <>
          <div className="grid gap-4 grid-cols-1 md:grid-cols-2 xl:grid-cols-4">
            <ShiftColumn
              title="🍳 Kitchen team AM"
              emoji="🍳"
              shiftKey="morning"
              count={mC}
              entries={morning}
              edits={edits}
              isPast={date < todayIso()}
              onStatus={setStatus}
              onReason={setReason}
              onSaveOne={saveOne}
              savingId={savingOne}
              touched={touched}
            />
            <ShiftColumn
              title="🍳 Kitchen team PM"
              emoji="🍳"
              shiftKey="evening"
              count={eC}
              entries={evening}
              edits={edits}
              isPast={date < todayIso()}
              onStatus={setStatus}
              onReason={setReason}
              onSaveOne={saveOne}
              savingId={savingOne}
              touched={touched}
            />
            <ShiftColumn
              title="💻 Tech team"
              emoji="💻"
              shiftKey="tech"
              count={tC}
              entries={tech}
              edits={edits}
              isPast={date < todayIso()}
              onStatus={setStatus}
              onReason={setReason}
              onSaveOne={saveOne}
              savingId={savingOne}
              touched={touched}
            />
            <ShiftColumn
              title="⚙️ Ops team"
              emoji="⚙️"
              shiftKey="ops"
              count={oC}
              entries={ops}
              edits={edits}
              isPast={date < todayIso()}
              onStatus={setStatus}
              onReason={setReason}
              onSaveOne={saveOne}
              savingId={savingOne}
              touched={touched}
            />
          </div>
        </>
      )}

    </div>
  );
}

function ShiftColumn(props: {
  title: string;
  emoji: string;
  shiftKey: "morning" | "evening" | "tech" | "ops";
  count: { total: number; present: number; absent: number; half: number; notMarked: number };
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
}) {
  const { title, count } = props;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      {/* Static header — just a summary, not clickable */}
      <div className="w-full px-4 py-3 border-b border-slate-200 bg-slate-50/60">
        <div className="text-[11px] uppercase tracking-wider text-slate-500">
          {title}
        </div>
        <div className="mt-0.5 text-xl font-semibold text-slate-900">
          {count.present}/{count.total}
        </div>
        <div className="mt-0.5 text-[10px] text-slate-500">
          {count.absent} absent · {count.half} half · {count.notMarked} not marked
        </div>
      </div>

      {/* Rows live inside the same card, directly below the header */}
      {props.entries.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400">
          No one on this shift.
        </div>
      ) : (
        <RowList {...props} />
      )}
    </div>
  );
}

function RowList({
  entries,
  edits,
  isPast,
  onStatus,
  onReason,
  onSaveOne,
  savingId,
  touched,
}: {
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
}) {
  return (
    <ul className="space-y-2 p-3">
      {entries.map((e) => {
        const ed = edits[e.employee_id] ?? { status: e.status, reason: e.reason ?? "" };
        const isTouched = touched.has(e.employee_id);
        return (
          <li
            key={e.employee_id}
            className={`rounded-xl border p-3 transition ${
              isTouched
                ? "border-indigo-300 bg-indigo-50"
                : "border-slate-200 bg-slate-50/40"
            }`}
          >
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  name={e.name || e.employee_code}
                  selfieUrl={e.check_in_selfie_url}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                    <Link
                      href={`/admin/employees/${e.employee_id}`}
                      className="font-bold text-slate-900 hover:text-indigo-700 truncate text-sm"
                    >
                      {firstName(e.name) || e.employee_code}
                    </Link>
                    {e.source === "log" && e.check_in_at && (
                      <span className="text-[11px] text-emerald-700 whitespace-nowrap">
                        ✓{" "}
                        {new Date(e.check_in_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    )}
                    {e.source === "leave" && (
                      <span className="text-[11px] text-violet-700 whitespace-nowrap">
                        🌴 leave
                      </span>
                    )}
                    {e.status === "pending_review" && (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">
                        ⚠ pending
                      </span>
                    )}
                    {e.status === "no_record" && isPast && (
                      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        ❓ no record
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono truncate">
                    {e.employee_code}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <StatusBtn
                  label="Present"
                  color="emerald"
                  active={ed.status === "present"}
                  onClick={() => onStatus(e.employee_id, "present")}
                />
                <StatusBtn
                  label="Half"
                  color="amber"
                  active={ed.status === "half_day"}
                  onClick={() => onStatus(e.employee_id, "half_day")}
                />
                <StatusBtn
                  label="Absent"
                  color="rose"
                  active={ed.status === "absent"}
                  onClick={() => onStatus(e.employee_id, "absent")}
                />
              </div>

              {isTouched &&
                (ed.status === "absent" || ed.status === "half_day") && (
                  <input
                    value={ed.reason}
                    onChange={(ev) => onReason(e.employee_id, ev.target.value)}
                    placeholder="Reason (optional) — e.g. Sick, Personal"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                )}

              {isTouched && (
                <button
                  type="button"
                  onClick={() => onSaveOne(e.employee_id)}
                  disabled={savingId === e.employee_id}
                  className="mt-1 w-full rounded-lg bg-indigo-500 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
                >
                  {savingId === e.employee_id ? "Saving…" : "💾 Save"}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ShiftSection({
  title,
  emoji,
  count,
  entries,
  edits,
  isPast,
  onStatus,
  onReason,
  onSaveOne,
  savingId,
  touched,
}: {
  title: string;
  emoji: string;
  count: { total: number; present: number; absent: number; half: number; notMarked: number };
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
}) {
  if (entries.length === 0) return null;
  // Header (title + count pills) lives in the top tile row now, so this
  // section is just the employee cards stacked vertically.
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">

      <ul className="space-y-2">
        {entries.map((e) => {
          const ed = edits[e.employee_id] ?? { status: e.status, reason: e.reason ?? "" };
          const isTouched = touched.has(e.employee_id);
          return (
            <li
              key={e.employee_id}
              className={`rounded-xl border p-3 transition ${
                isTouched
                  ? "border-indigo-300 bg-indigo-50"
                  : "border-slate-200 bg-slate-50/40"
              }`}
            >
              <div className="flex flex-col gap-2.5">
                {/* Identity row: avatar + first name (+ inline check-in time)
                    + small code/badge line below. Keeping name to FIRST word
                    keeps the row compact in the narrow column layout. */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar
                    name={e.name || e.employee_code}
                    selfieUrl={e.check_in_selfie_url}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 flex-wrap min-w-0">
                      <Link
                        href={`/admin/employees/${e.employee_id}`}
                        className="font-bold text-slate-900 hover:text-indigo-700 truncate text-sm"
                      >
                        {firstName(e.name) || e.employee_code}
                      </Link>
                      {e.source === "log" && e.check_in_at && (
                        <span className="text-[11px] text-emerald-700 whitespace-nowrap">
                          ✓{" "}
                          {new Date(e.check_in_at).toLocaleTimeString("en-IN", {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      )}
                      {e.source === "leave" && (
                        <span className="text-[11px] text-violet-700 whitespace-nowrap">
                          🌴 leave
                        </span>
                      )}
                      {e.status === "pending_review" && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">
                          ⚠ pending
                        </span>
                      )}
                      {e.status === "no_record" && isPast && (
                        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                          ❓ no record
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono truncate">
                      {e.employee_code}
                    </div>
                  </div>
                </div>

                {/* Action buttons row: always full-width, 3 equal columns */}
                <div className="grid grid-cols-3 gap-1.5">
                  <StatusBtn
                    label="Present"
                    color="emerald"
                    active={ed.status === "present"}
                    onClick={() => onStatus(e.employee_id, "present")}
                  />
                  <StatusBtn
                    label="Half"
                    color="amber"
                    active={ed.status === "half_day"}
                    onClick={() => onStatus(e.employee_id, "half_day")}
                  />
                  <StatusBtn
                    label="Absent"
                    color="rose"
                    active={ed.status === "absent"}
                    onClick={() => onStatus(e.employee_id, "absent")}
                  />
                </div>
              </div>

              {touched.has(e.employee_id) &&
                (ed.status === "absent" || ed.status === "half_day") && (
                  <input
                    value={ed.reason}
                    onChange={(ev) => onReason(e.employee_id, ev.target.value)}
                    placeholder="Reason (optional) — e.g. Sick, Personal, Half day morning"
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                )}

              {touched.has(e.employee_id) && (
                <button
                  type="button"
                  onClick={() => onSaveOne(e.employee_id)}
                  disabled={savingId === e.employee_id}
                  className="mt-2 w-full rounded-lg bg-indigo-500 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
                >
                  {savingId === e.employee_id ? "Saving…" : "💾 Save"}
                </button>
              )}
            </li>
          );
        })}
      </ul>

    </section>
  );
}

function Avatar({
  name,
  selfieUrl,
}: {
  name: string;
  selfieUrl: string | null;
}) {
  if (selfieUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={selfieUrl}
        alt={name}
        className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
      />
    );
  }
  // No selfie yet — show initials in a palette deterministic from name
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const palettes = [
    "bg-indigo-100 text-indigo-700",
    "bg-emerald-100 text-emerald-700",
    "bg-amber-100 text-amber-700",
    "bg-rose-100 text-rose-700",
    "bg-violet-100 text-violet-700",
    "bg-sky-100 text-sky-700",
  ];
  // Stable hash → palette index
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const palette = palettes[hash % palettes.length];

  return (
    <div
      className={`h-10 w-10 shrink-0 rounded-full flex items-center justify-center text-[12px] font-semibold ring-1 ring-slate-200 ${palette}`}
      title={name}
    >
      {initials || "?"}
    </div>
  );
}

function CountPill({
  bg,
  fg,
  emoji,
  n,
}: {
  bg: string;
  fg: string;
  emoji: string;
  n: number;
}) {
  if (n === 0)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 text-slate-400">
        {emoji} 0
      </span>
    );
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${bg} ${fg}`}
    >
      {emoji} {n}
    </span>
  );
}

function StatusBtn({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: "emerald" | "amber" | "rose";
  active: boolean;
  onClick: () => void;
}) {
  const palette = {
    emerald: active
      ? "bg-emerald-500 text-white border-emerald-500"
      : "border-slate-300 text-slate-400 hover:border-emerald-700 hover:text-emerald-700",
    amber: active
      ? "bg-amber-500 text-white border-amber-500"
      : "border-slate-300 text-slate-400 hover:border-amber-700 hover:text-amber-700",
    rose: active
      ? "bg-rose-500 text-white border-rose-500"
      : "border-slate-300 text-slate-400 hover:border-rose-700 hover:text-rose-700",
  }[color];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border py-1.5 text-xs font-medium transition ${palette}`}
    >
      {label}
    </button>
  );
}

function Tile({
  label,
  value,
  sub,
  tone,
  onClick,
  active,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: "amber";
  onClick?: () => void;
  active?: boolean;
}) {
  const palette = active
    ? "border-indigo-500 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-300"
    : tone === "amber"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-slate-200 bg-white text-slate-800";

  const interactive = onClick
    ? "cursor-pointer hover:shadow-sm hover:border-indigo-300 transition relative"
    : "";

  const content = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="text-[10px] uppercase tracking-wider opacity-80">{label}</div>
        {onClick && (
          <span aria-hidden className="text-[10px] opacity-60">
            {active ? "▾ open" : "▸ filter"}
          </span>
        )}
      </div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] opacity-70">{sub}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`text-left rounded-xl border p-3 ${palette} ${interactive}`}
      >
        {content}
      </button>
    );
  }
  return <div className={`rounded-xl border p-3 ${palette}`}>{content}</div>;
}
