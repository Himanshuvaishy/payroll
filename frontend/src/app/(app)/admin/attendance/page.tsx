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
  // Effective shift FOR THIS DATE — after applying any one-day
  // override. `default_shift` is the employee's permanent shift on
  // file; `shift_overridden` is true when the two differ.
  shift: "morning" | "evening" | "tech" | "ops";
  default_shift?: "morning" | "evening" | "tech" | "ops";
  shift_overridden?: boolean;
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
  check_in_latitude: number | null;
  check_in_longitude: number | null;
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

// Friendly team name for each shift code. Matches the dashboard helper so
// admins see "Kitchen team AM" instead of "morning shift" everywhere.
function shiftLabel(shift: string): string {
  switch (shift) {
    case "morning":
      return "Kitchen team AM";
    case "evening":
      return "Kitchen team PM";
    case "tech":
      return "Tech team";
    case "ops":
      return "Ops team";
    default:
      return shift;
  }
}

// A row from the /shifts endpoint. Source of truth for everything
// shift-related on this page — late-by math, column rendering,
// Team timings panel. Admin can edit / add / soft-delete via the
// panel; new rows immediately drive new columns on the next render.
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

// Used while /shifts is loading. Keeps the math from going silently
// wrong if the API hiccups; once shifts arrive we use those.
const DEFAULT_LATE_AFTER_MIN = 8 * 60;

// Format an "HH:MM" 24-hour string into "h:MM AM/PM" for display
// inside team-card headers. Matches the time-input widget that
// renders 24h values like "15:00" as "03:00 PM" in the browser.
function formatHHMM(s: string | null | undefined): string {
  if (!s) return "—";
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return s;
  const h24 = Number(m[1]);
  const min = m[2];
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${period}`;
}

// Parse "HH:MM" → minutes-since-midnight. Returns null on garbage so
// callers can fall back; we treat that as 8 AM by convention (see
// cutoffMinForShift below).
function parseHHMM(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

// Resolve the late-cutoff (IST minutes) for a given shift code from
// the live shifts list. Falls back to 08:00 if the shift code isn't
// found — same behaviour as the legacy hardcoded map.
function cutoffMinForShift(code: string, shifts: Shift[]): number {
  const s = shifts.find((s) => s.code === code);
  if (!s) return DEFAULT_LATE_AFTER_MIN;
  return parseHHMM(s.late_after_time) ?? DEFAULT_LATE_AFTER_MIN;
}

// How long the employee was late vs their shift cutoff, expressed as
// "1h 12m" / "27m" / "<1m". Used on the pending-review card and the
// per-row chip on each Daily entry.
function lateBy(checkInIso: string, code: string, shifts: Shift[]): string {
  const cutoff = cutoffMinForShift(code, shifts);
  const utc = new Date(checkInIso);
  // Convert UTC to IST (UTC+5:30)
  const istMs = utc.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const istMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const delta = istMin - cutoff;
  if (delta < 1) return "<1m";
  const h = Math.floor(delta / 60);
  const m = delta % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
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

  // Live shifts list (source of truth for cutoffs + columns). Empty
  // array while loading; lateBy() falls back to 08:00 in that case.
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [timingsOpen, setTimingsOpen] = useState(false);
  const [savingShiftId, setSavingShiftId] = useState<number | "new" | null>(null);

  async function loadShifts() {
    try {
      const r = await api<{ data: Shift[] }>("/shifts");
      setShifts(r.data);
    } catch {
      // Non-critical: the page still loads; late-by math defaults.
    }
  }

  async function saveShift(shift: Shift, patch: Partial<Shift>) {
    // Validate before sending so the panel can show a friendly
    // error instead of a 422 from the backend.
    const merged = { ...shift, ...patch };
    const s = parseHHMM(merged.start_time);
    const l = parseHHMM(merged.late_after_time);
    const e = parseHHMM(merged.end_time);
    if (s === null || l === null || e === null) {
      setErr(`${merged.name}: enter Start, Late after, and End as HH:MM (24-hour).`);
      return;
    }
    if (l < s) {
      setErr(`${merged.name}: "Late after" (${merged.late_after_time}) is before "Start" (${merged.start_time}).`);
      return;
    }
    if (e <= s) {
      setErr(`${merged.name}: "End" (${merged.end_time}) must be after "Start" (${merged.start_time}).`);
      return;
    }

    setSavingShiftId(shift.id);
    setErr(null);
    setInfo(null);
    try {
      await api(`/shifts/${shift.id}`, { method: "PATCH", body: patch });
      setInfo("Saved. New cutoffs apply from the next check-in.");
      await loadShifts();
      await load(date);
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Could not save shift.");
    } finally {
      setSavingShiftId(null);
    }
  }

  async function addShift(payload: Omit<Shift, "id" | "sort_order" | "active">) {
    const s = parseHHMM(payload.start_time);
    const l = parseHHMM(payload.late_after_time);
    const e = parseHHMM(payload.end_time);
    if (!payload.code.match(/^[a-z0-9_]+$/)) {
      setErr("Team code must be lowercase letters / digits / underscores only.");
      return;
    }
    if (!payload.name.trim()) {
      setErr("Team name is required.");
      return;
    }
    if (s === null || l === null || e === null) {
      setErr("Enter Start, Late after, and End as HH:MM (24-hour).");
      return;
    }
    if (l < s) {
      setErr(`"Late after" must be at or after "Start".`);
      return;
    }
    if (e <= s) {
      setErr(`"End" must be after "Start".`);
      return;
    }

    setSavingShiftId("new");
    setErr(null);
    setInfo(null);
    try {
      await api("/shifts", { method: "POST", body: payload });
      setInfo(`Added team "${payload.name}". Assign employees to it via the employee detail page.`);
      await loadShifts();
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Could not add team.");
    } finally {
      setSavingShiftId(null);
    }
  }

  async function deleteShift(shift: Shift) {
    if (!confirm(`Delete team "${shift.name}"? Employees still assigned to it will block the delete.`)) return;
    setSavingShiftId(shift.id);
    setErr(null);
    setInfo(null);
    try {
      await api(`/shifts/${shift.id}`, { method: "DELETE" });
      setInfo(`Deleted "${shift.name}".`);
      await loadShifts();
      await load(date);
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Could not delete team.");
    } finally {
      setSavingShiftId(null);
    }
  }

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

  // `silent=true` is used by the background auto-refresh so the page
  // doesn't flash a "Loading…" placeholder or reset the admin's in-
  // progress reason text every 10 seconds.
  async function load(d: string, opts?: { silent?: boolean }) {
    const silent = opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setErr(null);
      setInfo(null);
    }
    try {
      const r = await api<{ data: { date: string; entries: RollCallEntry[] } }>(
        `/admin/attendance/roll-call?date=${d}`
      );
      setEntries(r.data.entries);

      // Mirror server truth exactly — no more auto-converting
      // "no_record" → "absent" for button pre-highlighting. The task
      // manager team (using GET /absences) flagged this as misleading:
      // the red Absent buttons made it look like 5 unmarked rows had
      // been marked absent, but the API only ever returned the 1 row
      // actually saved as absent. Now the buttons stay grey for
      // no_record rows until admin makes an explicit choice, which
      // matches what the API persists.
      if (silent) {
        setEdits((prev) => {
          const next = { ...prev };
          r.data.entries.forEach((e) => {
            if (touched.has(e.employee_id)) return; // don't clobber edits
            next[e.employee_id] = {
              status: e.status,
              reason: e.reason ?? "",
            };
          });
          return next;
        });
      } else {
        const initial: Record<number, Edit> = {};
        r.data.entries.forEach((e) => {
          initial[e.employee_id] = {
            status: e.status,
            reason: e.reason ?? "",
          };
        });
        setEdits(initial);
        setTouched(new Set());
      }
    } catch (e) {
      if (!silent) setErr(e instanceof Error ? e.message : "Could not load");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void load(date);
    void loadPending();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  // /shifts fetch is independent of the date — load once on mount.
  // Re-fetched after every save/create/delete so the in-memory copy
  // and the panel stay in sync.
  useEffect(() => {
    void loadShifts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear the red sidebar badge the moment an admin lands here. The
  // Daily Attendance badge sums late-review + leave counts, so we
  // dismiss both surfaces. New items arriving later will re-trigger
  // the badge because their inserted_at will be newer than this stamp.
  useEffect(() => {
    void Promise.all([
      api("/approvals/seen", { method: "POST", body: { surface: "attendance" } }),
      api("/approvals/seen", { method: "POST", body: { surface: "leaves" } }),
    ])
      .then(() => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("approvals-updated"));
        }
      })
      .catch(() => {
        /* non-critical; badge will clear on next 30s poll */
      });
  }, []);

  // Live auto-refresh — every 10s pull the latest roll-call + pending
  // reviews in the background WITHOUT flashing a Loading… placeholder
  // or clobbering the admin's in-progress edits. Pauses while the tab
  // is hidden. Only polls when viewing today (history doesn't change).
  useEffect(() => {
    if (date !== todayIso()) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void load(date, { silent: true });
      void loadPending();
    };
    const id = window.setInterval(tick, 10_000);
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void load(date, { silent: true });
        void loadPending();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  function setStatus(empId: number, status: Status) {
    let nextStatus: Status = status;
    let nextReason = "";
    setEdits((prev) => {
      const current = prev[empId];
      const original = entries.find((e) => e.employee_id === empId);
      // Toggle: clicking the already-active button reverts to the
      // server's original status. If the original was "no_record"
      // (no log at all), reverting goes back to no_record so the
      // three buttons all turn grey again (matching the truth).
      const originalStatus: Status = original?.status ?? "no_record";
      nextStatus = current?.status === status ? originalStatus : status;
      nextReason = current?.reason ?? "";
      return { ...prev, [empId]: { ...current, status: nextStatus, reason: nextReason } };
    });
    setTouched((prev) => {
      const next = new Set(prev);
      next.add(empId);
      return next;
    });
    // Auto-save the choice immediately — no Save button. If the admin
    // changes their mind they click another status (or the same one to
    // toggle off) and that fires another save.
    void saveOneInline(empId, nextStatus, nextReason);
  }

  // Internal save used by auto-save on status click. We can't call the
  // existing `saveOne` because it reads from state, which hasn't flushed
  // yet (React batches the setEdits update). So we pass the freshly-
  // computed status + reason explicitly.
  async function saveOneInline(empId: number, status: Status, reason: string) {
    const e = entries.find((x) => x.employee_id === empId);
    if (!e) return;
    // Don't try to POST no_record / pending_review — backend's
    // mark_daily endpoint only accepts present/absent/half_day and
    // would return bad_status. These statuses are visual-only on the
    // client (mean "no decision yet" / "awaiting admin review").
    if (status !== "present" && status !== "absent" && status !== "half_day") {
      return;
    }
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
              status,
              reason: reason || null,
            },
          ],
        },
      });
      // Briefly flash a success message but don't block — admin can keep
      // clicking through the list without waiting.
      setInfo(`✓ ${e.name || e.employee_code} saved`);
      // Quietly refresh in the background so the count tile stays in sync.
      void load(date);
    } catch (err) {
      setErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingOne(null);
    }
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

  // Per-day shift override — admin flips an employee between
  // morning and evening for THIS DATE only. The employee's
  // permanent `shift` is untouched, so tomorrow they default back
  // to their normal team. Stored in the `shift_overrides` table;
  // resolved on read via Payroll.HR.shift_for_date/2.
  async function changeShift(empId: number, newShift: string) {
    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      await api(`/employees/${empId}/shift-override`, {
        method: "POST",
        body: { date, shift: newShift },
      });
      setInfo(`Shift changed for ${date} only — reverts to default tomorrow.`);
      await load(date);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not change shift");
    } finally {
      setSavingOne(null);
    }
  }

  // Drop the override for this date — employee goes back to their
  // permanent shift on this date. Used when the admin set an
  // override by mistake or the cover-shift was no longer needed.
  async function clearShiftOverride(empId: number) {
    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      await api(`/employees/${empId}/shift-override?date=${encodeURIComponent(date)}`, {
        method: "DELETE",
      });
      setInfo("Reverted to the employee's default shift.");
      await load(date);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not clear override");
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

  // Group by shift code. Buckets one entry-list per active shift,
  // plus a single "other" bucket for any employee whose shift code
  // isn't in the shifts table (deactivated shift, or a code that
  // got removed without reassigning). That catch-all keeps people
  // visible on this page no matter what's been edited.
  const entriesByShift: Record<string, RollCallEntry[]> = {};
  shifts.forEach((s) => {
    entriesByShift[s.code] = entries.filter((e) => e.shift === s.code);
  });
  const orphans = entries.filter(
    (e) => !shifts.some((s) => s.code === e.shift),
  );

  // Counters reflect the SERVER's truth (e.status) — not the local
  // `edits` map. Previously we used edits, which auto-converted
  // "no_record" → "absent" for button pre-highlighting; that made the
  // counter incorrectly report 0 not-marked when the kitchen team
  // had 5 people with no log on file. Now we count what the DB
  // actually says.
  function countFor(group: RollCallEntry[]) {
    return {
      total: group.length,
      present: group.filter((e) => e.status === "present").length,
      absent: group.filter((e) => e.status === "absent").length,
      half: group.filter((e) => e.status === "half_day").length,
      // Split pending (late check-in awaiting admin) from no_record
      // (no log at all). Both block payroll but they're different
      // problems — admin should see both numbers separately.
      pending: group.filter((e) => e.status === "pending_review").length,
      notMarked: group.filter((e) => e.status === "no_record").length,
    };
  }

  const countsByShift: Record<string, ReturnType<typeof countFor>> = {};
  shifts.forEach((s) => {
    countsByShift[s.code] = countFor(entriesByShift[s.code] || []);
  });
  const orphansCount = countFor(orphans);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Daily attendance</h1>
            {date === todayIso() && (
              <span
                title="Auto-refreshes every 10 seconds — no need to F5"
                className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-700"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                </span>
                Live
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Bird&rsquo;s-eye view of your teams.
          </p>
        </div>
        <div className="flex items-end gap-2 flex-wrap">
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
          <Link
            href="/admin/holidays"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            🏖 Holidays
          </Link>
          <ExportMenu currentDate={date} />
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
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="truncate text-sm font-medium text-slate-900">
                        {p.employee_name || p.employee_code}
                      </span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500">
                        {shiftLabel(p.shift)}
                      </span>
                      {/* How late the employee was — calculated against the
                          shift's official cutoff. Helps admin decide:
                          a 5-min delay is different from a 2-hour one. */}
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                        ⏱ {lateBy(p.check_in_at, p.shift, shifts)} late
                      </span>
                    </div>
                    <div className="mt-1 text-sm text-slate-700">
                      Checked in at{" "}
                      <span className="font-semibold">
                        {new Date(p.check_in_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>{" "}
                      <span className="text-slate-500">
                        · {new Date(p.work_date).toLocaleDateString("en-IN")}
                      </span>
                    </div>
                    <div className="mt-1 text-sm text-slate-700">
                      <span className="text-slate-500">Reason: </span>
                      <span className="font-medium">{p.late_reason || "—"}</span>
                    </div>
                    {p.latitude != null && p.longitude != null && (
                      <a
                        href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline"
                      >
                        📍 View location on map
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
          {/* Shift management moved to its own page (2026-05-18) to
              avoid the "team" terminology collision with /admin/teams
              (which are organisational departments, not timings).
              Keep this page focused on the daily roll-call. */}
          <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3">
            <div className="flex items-center gap-2">
              <span className="text-base">⚙</span>
              <span className="text-sm font-medium text-slate-800">
                {shifts.length} shift{shifts.length === 1 ? "" : "s"} configured
              </span>
              <span className="text-[11px] text-slate-500">
                {shifts.map((s) => s.name).join(" · ")}
              </span>
            </div>
            <Link
              href="/admin/shifts"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Manage shifts →
            </Link>
          </section>

          {/* Grid columns scale to the number of shifts so 4 fits as 2x2
              on tablets and 4 wide on desktop. With 5+ teams it wraps
              naturally. */}
          <div
            className={`grid gap-4 grid-cols-1 md:grid-cols-2 ${
              shifts.length >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"
            }`}
          >
            {shifts.map((s) => {
              const emojiPrefix = s.emoji ? `${s.emoji} ` : "";
              return (
                <ShiftColumn
                  key={s.code}
                  title={`${emojiPrefix}${s.name}`}
                  emoji={s.emoji || ""}
                  shiftKey={s.code}
                  count={countsByShift[s.code] || countFor([])}
                  entries={entriesByShift[s.code] || []}
                  edits={edits}
                  isPast={date < todayIso()}
                  date={date}
                  onStatus={setStatus}
                  onReason={setReason}
                  onSaveOne={saveOne}
                  onChangeShift={changeShift}
                  onClearShiftOverride={clearShiftOverride}
                  savingId={savingOne}
                  touched={touched}
                  shiftRow={s}
                />
              );
            })}
            {orphans.length > 0 && (
              <ShiftColumn
                key="__orphans"
                title="👥 Other / unassigned"
                emoji="👥"
                shiftKey="__orphans"
                count={orphansCount}
                entries={orphans}
                edits={edits}
                isPast={date < todayIso()}
                date={date}
                onStatus={setStatus}
                onReason={setReason}
                onSaveOne={saveOne}
                onChangeShift={changeShift}
                onClearShiftOverride={clearShiftOverride}
                savingId={savingOne}
                touched={touched}
                shiftRow={null}
              />
            )}
          </div>
        </>
      )}

    </div>
  );
}

function TeamTimingsPanel({
  open,
  setOpen,
  shifts,
  savingId,
  onSaveShift,
  onAddShift,
  onDeleteShift,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  shifts: Shift[];
  savingId: number | "new" | null;
  onSaveShift: (shift: Shift, patch: Partial<Shift>) => void;
  onAddShift: (payload: Omit<Shift, "id" | "sort_order" | "active">) => void;
  onDeleteShift: (shift: Shift) => void;
}) {
  // Local draft state per row so admin's in-progress edits aren't
  // clobbered by a /shifts refetch that fires after they save a
  // different row.
  const [drafts, setDrafts] = useState<Record<number, Partial<Shift>>>({});
  const [adding, setAdding] = useState<boolean>(false);
  const [newDraft, setNewDraft] = useState<Omit<Shift, "id" | "sort_order" | "active">>({
    code: "",
    name: "",
    emoji: "🧑‍🍳",
    start_time: "09:00",
    late_after_time: "09:15",
    end_time: "18:00",
  });

  function draftFor(s: Shift): Shift {
    return { ...s, ...(drafts[s.id] || {}) };
  }

  function updateDraft(s: Shift, patch: Partial<Shift>) {
    setDrafts({ ...drafts, [s.id]: { ...(drafts[s.id] || {}), ...patch } });
  }

  function hasUnsavedChanges(s: Shift): boolean {
    const d = drafts[s.id];
    if (!d) return false;
    return Object.entries(d).some(([k, v]) => (s as unknown as Record<string, unknown>)[k] !== v);
  }

  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-5 py-4 text-left hover:bg-slate-50 rounded-2xl"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <span className="text-base">⚙</span>
          <h2 className="text-sm font-semibold tracking-tight text-slate-800">
            Team timings
          </h2>
          <span className="text-[11px] text-slate-500">
            · {shifts.length} team{shifts.length === 1 ? "" : "s"} · changes apply to every employee on that team
          </span>
        </div>
        <span className="text-xs text-slate-500">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="border-t border-slate-200 px-5 py-4 space-y-3">
          {shifts.map((s) => {
            const d = draftFor(s);
            const dirty = hasUnsavedChanges(s);
            const busy = savingId === s.id;
            return (
              <div
                key={s.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/50 p-2"
              >
                <div className="w-44 shrink-0 text-sm font-medium text-slate-800">
                  <span className="mr-1">{d.emoji || "👥"}</span>
                  <input
                    type="text"
                    value={d.name}
                    onChange={(e) => updateDraft(s, { name: e.target.value })}
                    className="w-32 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <div className="text-[10px] text-slate-500 font-mono mt-0.5 ml-5">{s.code}</div>
                </div>
                <TimeInput
                  label="Start"
                  value={d.start_time}
                  onChange={(v) => updateDraft(s, { start_time: v })}
                />
                <TimeInput
                  label="Late after"
                  value={d.late_after_time}
                  onChange={(v) => updateDraft(s, { late_after_time: v })}
                />
                <TimeInput
                  label="End"
                  value={d.end_time}
                  onChange={(v) => updateDraft(s, { end_time: v })}
                />
                <div className="ml-auto flex items-center gap-2">
                  {dirty && (
                    <button
                      type="button"
                      onClick={() => onSaveShift(s, drafts[s.id] || {})}
                      disabled={busy}
                      className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
                    >
                      {busy ? "Saving…" : "Save"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteShift(s)}
                    disabled={busy}
                    title="Delete this team (blocked if employees are still assigned)"
                    className="rounded-md border border-rose-200 px-2 py-1.5 text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    ✕
                  </button>
                </div>
              </div>
            );
          })}

          {!adding && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="rounded-lg border border-dashed border-slate-300 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              + Add team
            </button>
          )}

          {adding && (
            <div className="rounded-lg border-2 border-dashed border-indigo-300 bg-indigo-50/40 p-3">
              <div className="text-xs font-semibold tracking-wider uppercase text-indigo-700 mb-2">
                New team
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[11px] text-slate-600">Display name</span>
                  <input
                    type="text"
                    value={newDraft.name}
                    onChange={(e) => setNewDraft({ ...newDraft, name: e.target.value })}
                    placeholder="Late night cleanup"
                    className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600">Code (stable id)</span>
                  <input
                    type="text"
                    value={newDraft.code}
                    onChange={(e) => setNewDraft({ ...newDraft, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })}
                    placeholder="late_cleanup"
                    className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600">Emoji (optional)</span>
                  <input
                    type="text"
                    value={newDraft.emoji ?? ""}
                    onChange={(e) => setNewDraft({ ...newDraft, emoji: e.target.value })}
                    placeholder="🌃"
                    className="mt-0.5 w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <TimeInput
                    label="Start"
                    value={newDraft.start_time}
                    onChange={(v) => setNewDraft({ ...newDraft, start_time: v })}
                  />
                  <TimeInput
                    label="Late after"
                    value={newDraft.late_after_time}
                    onChange={(v) => setNewDraft({ ...newDraft, late_after_time: v })}
                  />
                  <TimeInput
                    label="End"
                    value={newDraft.end_time}
                    onChange={(v) => setNewDraft({ ...newDraft, end_time: v })}
                  />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  disabled={savingId === "new"}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAddShift(newDraft);
                    // Optimistically reset so admin can chain-add.
                    // On error the form resets cleanly anyway.
                    setAdding(false);
                    setNewDraft({
                      code: "",
                      name: "",
                      emoji: "🧑‍🍳",
                      start_time: "09:00",
                      late_after_time: "09:15",
                      end_time: "18:00",
                    });
                  }}
                  disabled={savingId === "new"}
                  className="rounded-md bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
                >
                  {savingId === "new" ? "Adding…" : "Add team"}
                </button>
              </div>
            </div>
          )}

          <p className="pt-2 text-[11px] text-slate-500 leading-snug border-t border-slate-100">
            HH:MM in 24-hour IST. Changes apply to every employee on
            that team from the next check-in. Past late-marks on this
            page recompute against the new cutoff. The forgot-checkout
            reminder (end + 1h) and auto-checkout (end + 3h) use the
            same values.
          </p>
        </div>
      )}
    </section>
  );
}

function TimeInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-600">
      {label}
      <input
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
        step={60}
      />
    </label>
  );
}

function ShiftColumn(props: {
  title: string;
  emoji: string;
  shiftKey: string;
  count: { total: number; present: number; absent: number; half: number; pending: number; notMarked: number };
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  date: string;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  onChangeShift: (empId: number, newShift: string) => void;
  onClearShiftOverride?: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
  shiftRow: Shift | null;
}) {
  const { title, count, shiftRow } = props;

  // Cutoffs surfaced under the headline count so admin doesn't have
  // to scroll to the settings panel just to remind themselves "what
  // was the late cutoff for Tech today?". Falls back to "—" for the
  // synthetic "Other / unassigned" column where there's no Shift row.
  const startTime = shiftRow ? formatHHMM(shiftRow.start_time) : "—";
  const lateAfterTime = shiftRow ? formatHHMM(shiftRow.late_after_time) : "—";
  const endTime = shiftRow ? formatHHMM(shiftRow.end_time) : "—";

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      {/* Static header — just a summary, not clickable */}
      <div className="w-full px-4 py-3 border-b border-slate-200 bg-slate-50/60">
        <div className="text-xs uppercase tracking-wider text-slate-600 font-medium">
          {title}
        </div>
        <div className="mt-1 text-2xl font-semibold text-slate-900">
          {count.present}/{count.total}
        </div>
        {/* Shift cutoffs — quick reference so admin sees "what counts
            as late for this team today" without opening the settings
            panel. Edit values via the panel at the top of the page. */}
        <div className="mt-0.5 text-[11px] text-slate-500">
          <span className="font-medium text-slate-700">{startTime}</span>
          {" → "}
          <span className="font-medium text-slate-700">{endTime}</span>
          {" · late after "}
          <span className="font-medium text-slate-700">{lateAfterTime}</span>
        </div>
        {/* Breakdown reflects DB state. Pending = late check-in awaiting
            admin review; not marked = no log at all. They block payroll
            for different reasons so they're shown separately. Zeros are
            hidden so the header stays clean. */}
        <div className="mt-1 text-sm text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
          {count.absent > 0 && (
            <span>
              <span className="font-medium text-rose-700">{count.absent}</span> absent
            </span>
          )}
          {count.half > 0 && (
            <span>
              · <span className="font-medium text-amber-700">{count.half}</span> half
            </span>
          )}
          {count.pending > 0 && (
            <span>
              · <span className="font-medium text-amber-700">{count.pending}</span> pending
            </span>
          )}
          {count.notMarked > 0 && (
            <span>
              · <span className="font-medium text-slate-700">{count.notMarked}</span> not marked
            </span>
          )}
          {count.absent === 0 && count.half === 0 && count.pending === 0 && count.notMarked === 0 && (
            <span className="text-emerald-700 font-medium">All present</span>
          )}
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
  date,
  onStatus,
  onReason,
  onSaveOne,
  onChangeShift,
  onClearShiftOverride,
  savingId,
  touched,
}: {
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  date: string;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  onChangeShift: (empId: number, newShift: string) => void;
  onClearShiftOverride?: (empId: number) => void;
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
                    {/* Green check + time only when the log is still
                        Present or Half-day. Once admin marks the row
                        Absent we hide the success affordance — the
                        physical tap may have happened, but the day
                        shouldn't read as "in". Show a small "marked
                        absent" pill instead so the metadata isn't
                        lost. */}
                    {e.source === "log" && e.check_in_at && e.status !== "absent" && (
                      <span className="text-[11px] text-emerald-700 whitespace-nowrap inline-flex items-center gap-1">
                        ✓{" "}
                        {new Date(e.check_in_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                        {e.check_in_latitude != null && e.check_in_longitude != null && (
                          <a
                            href={`https://www.google.com/maps?q=${e.check_in_latitude},${e.check_in_longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            title="See check-in location on Google Maps"
                            className="text-indigo-600 hover:text-indigo-800"
                            onClick={(ev) => ev.stopPropagation()}
                          >
                            📍
                          </a>
                        )}
                      </span>
                    )}
                    {e.source === "log" && e.status === "absent" && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] uppercase tracking-wider text-rose-700">
                        marked absent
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
                  <div className="flex items-center gap-2 text-[10px] text-slate-500 truncate flex-wrap">
                    <span className="font-mono">{e.employee_code}</span>
                    {/* Inline per-day shift swap — kitchen team only.
                        Picks just the date, NOT the permanent shift,
                        so tomorrow the employee defaults back. Use
                        the employee detail page for permanent shift
                        changes. */}
                    {(e.shift === "morning" || e.shift === "evening") && (
                      <select
                        value={e.shift}
                        disabled={savingId === e.employee_id}
                        onChange={(ev) => {
                          const next = ev.target.value;
                          if (next === e.shift) return;
                          onChangeShift(e.employee_id, next);
                        }}
                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-600 focus:border-indigo-500 focus:outline-none"
                        title={`Swap shift for ${date} only — default reverts tomorrow`}
                      >
                        <option value="morning">AM</option>
                        <option value="evening">PM</option>
                      </select>
                    )}
                    {/* Override indicator — make it obvious that this
                        person's shift today is NOT their default, so
                        admin doesn't think the change was permanent. */}
                    {e.shift_overridden && e.default_shift && (
                      <span
                        className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-amber-700"
                        title={`Default shift is ${shiftLabel(e.default_shift)} — override applies only to ${date}`}
                      >
                        today only · default {e.default_shift === "morning" ? "AM" : "PM"}
                      </span>
                    )}
                    {e.shift_overridden && (
                      <button
                        type="button"
                        onClick={() => onClearShiftOverride?.(e.employee_id)}
                        disabled={savingId === e.employee_id}
                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[9px] text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        title={`Remove the override — ${firstName(e.name) || e.employee_code} goes back to ${shiftLabel(e.default_shift || e.shift)} on ${date}`}
                      >
                        ✕ revert
                      </button>
                    )}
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

              {/* Reason field appears only after admin picks Absent or Half.
                  Auto-save fired on the status click — the input is here
                  so admin can optionally annotate after the fact, and
                  blurring/Enter saves the reason via onSaveOne. */}
              {isTouched &&
                (ed.status === "absent" || ed.status === "half_day") && (
                  <input
                    value={ed.reason}
                    onChange={(ev) => onReason(e.employee_id, ev.target.value)}
                    onBlur={() => onSaveOne(e.employee_id)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter") onSaveOne(e.employee_id);
                    }}
                    placeholder="Reason (optional) — e.g. Sick, Personal"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                )}

              {savingId === e.employee_id && (
                <div className="mt-1 text-[11px] text-slate-500">Saving…</div>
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
                      {/* Suppress the green check + time when admin
                          marked the row Absent — see the parallel
                          comment in the wide-layout row above. */}
                      {e.source === "log" && e.check_in_at && e.status !== "absent" && (
                        <span className="text-[11px] text-emerald-700 whitespace-nowrap">
                          ✓{" "}
                          {new Date(e.check_in_at).toLocaleTimeString("en-IN", {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      )}
                      {e.source === "log" && e.status === "absent" && (
                        <span className="rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-rose-700">
                          marked absent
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

// One row in the export-menu dropdown: shows a range label + the date
// span, then two side-by-side buttons (Summary / Daily detail).
function RangeBlock({
  label,
  from,
  to,
  onDownload,
}: {
  label: string;
  from: string;
  to: string;
  onDownload: (from: string, to: string, flavor: "detail" | "summary") => void;
}) {
  return (
    <div className="border-t border-slate-200 first:border-t-0 px-4 py-2">
      <div className="text-sm font-medium text-slate-800">{label}</div>
      <div className="text-[11px] text-slate-500">{from} → {to}</div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onDownload(from, to, "summary")}
          title="One row per employee with totals — Save as PDF"
          className="rounded-md bg-emerald-100 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-200"
        >
          📄 Summary PDF
        </button>
        <button
          type="button"
          onClick={() => onDownload(from, to, "detail")}
          title="One row per employee per day — Save as PDF"
          className="rounded-md bg-indigo-100 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-200"
        >
          📄 Daily detail PDF
        </button>
      </div>
    </div>
  );
}

// Download attendance CSV for various windows: this week, this month,
// previous month, or a custom range. Hits /admin/attendance/export.csv
// with the appropriate from/to params and triggers a browser download
// with an auth header (so the CSV stays behind login).
function ExportMenu({ currentDate }: { currentDate: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-export-menu]")) {
        setOpen(false);
      }
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [open]);

  // Fetch the printable HTML report with auth headers, then open it
  // in a new tab via a blob URL. The HTML auto-triggers window.print()
  // on load — the admin just hits "Save as PDF" in the print dialog
  // (which is the default destination on every modern browser).
  async function download(from: string, to: string, flavor: "detail" | "summary" = "summary") {
    setBusy(true);
    try {
      const base = process.env.NEXT_PUBLIC_API_BASE || "/api/v1";
      const token = typeof window !== "undefined" ? localStorage.getItem("payroll_token") : null;
      const slug = typeof window !== "undefined" ? localStorage.getItem("payroll_company_slug") : null;
      const res = await fetch(
        `${base}/admin/attendance/report.html?type=${flavor}&from=${from}&to=${to}`,
        {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(slug ? { "X-Company-Slug": slug } : {}),
          },
        }
      );
      if (!res.ok) throw new Error(`Report failed (${res.status})`);
      const html = await res.text();
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, "_blank");
      if (!w) {
        // Pop-up blocked. Fall back to same-tab navigation.
        window.location.href = url;
      }
      // The blob URL stays valid as long as the new tab is open. Revoke
      // after a generous timeout so memory eventually frees.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      alert(e instanceof Error ? e.message : "Report failed");
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  // Date helpers — picks ranges relative to `currentDate` so the admin
  // can also export historical months by changing the date picker first.
  const ref = currentDate ? new Date(currentDate + "T00:00:00") : new Date();
  // Format a Date as YYYY-MM-DD using LOCAL components — important
  // because `toISOString()` converts to UTC first, and an IST May 1
  // 00:00 ends up as April 30 in UTC, breaking "This month" ranges.
  function toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
  }
  function ranges() {
    const today = ref;
    // This week (Mon → Sun)
    const dow = (today.getDay() + 6) % 7; // 0=Mon
    const monday = new Date(today);
    monday.setDate(today.getDate() - dow);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    // This month (day 1 → last day of current month, in local time)
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    // Previous month
    const prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const prevEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    return {
      week: [toIso(monday), toIso(sunday)] as [string, string],
      thisMonth: [toIso(monthStart), toIso(monthEnd)] as [string, string],
      prevMonth: [toIso(prevStart), toIso(prevEnd)] as [string, string],
    };
  }
  const r = ranges();

  return (
    <div className="relative" data-export-menu>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="rounded-lg bg-indigo-500 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
        disabled={busy}
      >
        {busy ? "Downloading…" : "⬇ Download attendance"}
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
          {/* Custom range comes FIRST per Divya — most monthly reviews
              use specific from/to dates, not a preset range. */}
          <div className="bg-indigo-50 px-4 py-2 text-[10px] uppercase tracking-wider text-indigo-700 font-semibold">
            ★ Custom range
          </div>
          <div className="px-4 py-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[11px] text-slate-600">
                From
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
              </label>
              <label className="block text-[11px] text-slate-600">
                To
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  if (customFrom && customTo) download(customFrom, customTo, "summary");
                }}
                disabled={!customFrom || !customTo}
                className="rounded-lg bg-emerald-500 px-2 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                📄 Summary PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  if (customFrom && customTo) download(customFrom, customTo, "detail");
                }}
                disabled={!customFrom || !customTo}
                className="rounded-lg bg-indigo-500 px-2 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                📄 Daily detail PDF
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 px-4 py-2 text-[10px] uppercase tracking-wider text-slate-500">
            Or pick a preset range
          </div>

          {/* Each range row offers BOTH downloads side-by-side so admin
              picks the range first, then the report style. */}
          <RangeBlock
            label="This week"
            from={r.week[0]}
            to={r.week[1]}
            onDownload={download}
          />
          <RangeBlock
            label="This month"
            from={r.thisMonth[0]}
            to={r.thisMonth[1]}
            onDownload={download}
          />
          <RangeBlock
            label="Previous month"
            from={r.prevMonth[0]}
            to={r.prevMonth[1]}
            onDownload={download}
          />
        </div>
      )}
    </div>
  );
}
