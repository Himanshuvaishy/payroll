"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  X,
  Clock,
  Plane,
  Palmtree,
  MapPin,
  TriangleAlert,
  ShieldCheck,
  Settings2,
  ChevronDown,
  Download,
  FileText,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { AttendancePreviewModal } from "./attendance-preview";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

type Status =
  | "present"
  | "absent"
  | "half_day"
  | "pending_review"
  | "pending_leave"        // leave applied for this date, status=pending
  | "pending_half_leave"   // half-day leave applied for this date, status=pending
  | "no_record";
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
  // ISO timestamp of when this attendance_log row was inserted. For
  // admin-marked rows (no selfie) we display "admin-marked · marked
  // at 11:14 AM" using this — it's the real moment admin clicked the
  // Present button, unlike the synthetic 9:30 IST stored in check_in_at.
  log_inserted_at: string | null;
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
  // Set for one-day "event shifts" (e.g. "Eid mubarak" on 30-May).
  // Recurring shifts (Kitchen AM/PM, Tech, Ops) leave this null.
  // The page treats event-shift columns identically to recurring ones;
  // the only difference is they're merged in from /shift-events for the
  // selected date, and only appear on that date.
  event_date?: string | null;
};

// Wire payload from GET /shift-events — one-day "event shifts" created
// from the Teams page. Merged into the `shifts` array on dates that
// have any.
type EventShift = {
  id: number;
  code: string;
  name: string;
  emoji: string | null;
  event_date: string;
  start_time: string;
  late_after_time: string;
  end_time: string;
  employee_ids: number[];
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
  // HR can see this page (read-only) but the Present/Half/Absent
  // buttons + per-row Save controls are gated on isAdmin. Added
  // 2026-05-26 — manager asked for Om to view team attendance
  // without authority to approve / mark.
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";
  const readOnly = !isAdmin && me?.role !== "hr"; // HR (Om) marks attendance like an admin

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
  // Emergency-checkout modal target. Set when admin clicks the
  // "🆘 Emergency checkout" button on a row; cleared on submit or
  // cancel. Holding the employee id + display name so the modal
  // can prompt by name.
  const [emergencyTarget, setEmergencyTarget] = useState<
    { empId: number; displayName: string } | null
  >(null);
  // Rows the admin has explicitly interacted with (clicked a status button
  // or typed in the reason field). Only these get the per-row Save button.
  const [touched, setTouched] = useState<Set<number>>(new Set());

  // Live shifts list (source of truth for cutoffs + columns). Empty
  // array while loading; lateBy() falls back to 08:00 in that case.
  // Shift edits happen on /admin/shifts now — this page just reads.
  const [shifts, setShifts] = useState<Shift[]>([]);

  async function loadShifts(forDate: string) {
    try {
      // Fetch recurring shifts (date-independent) AND event shifts
      // active on `forDate` in parallel, then merge — so on a day with
      // an event shift like "Eid mubarak", that shift appears as an
      // additional column alongside the usual Kitchen AM / PM / Tech /
      // Ops. On every other day the call returns no event shifts and
      // the columns are exactly the 4 recurring ones.
      const [recurring, events] = await Promise.all([
        api<{ data: Shift[] }>("/shifts"),
        api<{ data: EventShift[] }>(
          `/shift-events?from=${forDate}&to=${forDate}`,
        ).catch(() => ({ data: [] as EventShift[] })),
      ]);
      const eventCols: Shift[] = (events.data || []).map((e) => ({
        id: e.id,
        code: e.code,
        // Event shift — rendered with a neutral marker in the column header.
        name: e.name,
        emoji: e.emoji ?? "",
        start_time: e.start_time,
        late_after_time: e.late_after_time,
        end_time: e.end_time,
        sort_order: 10_000,
        active: true,
        event_date: e.event_date,
      }));
      setShifts([...recurring.data, ...eventCols]);
    } catch {
      // Non-critical: the page still loads; late-by math defaults.
    }
  }

  // Shift CRUD (saveShift / addShift / deleteShift) moved to
  // /admin/shifts on 2026-05-18; this page reads /shifts but no
  // longer mutates it.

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
    // Re-fetch shifts on date change because event shifts are date-
    // scoped: an "Eid mubarak" event on 30-May should appear as a
    // column on that date and disappear on every other date.
    void loadShifts(date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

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
      setInfo(`${e.name || e.employee_code} saved`);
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

  // Emergency check-out — admin/owner stamps check_out_at on the
  // open log when the employee forgot to tap out themselves. Per
  // Divya 2026-06-08 (Ravi finished his kitchen shift without
  // tapping out). Backend bypasses selfie/GPS/8h-gate guards.
  //
  // The modal flow lives below; this function only opens it. The
  // actual API call runs from submitEmergencyCheckout once the user
  // picks a reason. We keep them separate so the reason is mandatory
  // (no implicit "Forgot to tap out" default that buries the actual
  // context in audit logs).
  function emergencyCheckout(empId: number, displayName: string) {
    setEmergencyTarget({ empId, displayName });
  }

  // Owner/admin/HR "reset to normal" for a wrong same-day mark (e.g.
  // Beauty marked Barjan by mistake on the shared phone). Deletes the
  // day's attendance_log so the row goes back to un-marked — neither
  // present, half, nor absent. They can be re-marked after. Accidental
  // shift changes are undone separately via the per-row "revert" chip.
  // Per Himanshu 2026-06-25.
  async function clearMark(empId: number, displayName: string) {
    if (
      !window.confirm(
        `Reset ${displayName}'s mark for ${date} back to normal (un-marked)? This removes today's present / half / absent record — they can be re-marked after.`
      )
    )
      return;
    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      await api("/admin/attendance/delete-mark", {
        method: "POST",
        body: { employee_id: empId, date },
      });
      setInfo(`${displayName} reset to normal (un-marked) for ${date}.`);
      void load(date);
    } catch (err) {
      const e = err as { body?: { error?: string; message?: string }; message?: string };
      setErr(e?.body?.message || e?.body?.error || e?.message || "Couldn't reset the mark");
    } finally {
      setSavingOne(null);
    }
  }

  async function submitEmergencyCheckout(reason: string, dayStatus: "full" | "half" | "absent") {
    if (!emergencyTarget) return;
    const { empId, displayName } = emergencyTarget;
    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      await api("/admin/attendance/emergency-checkout", {
        method: "POST",
        body: { employee_id: empId, date, reason, day_status: dayStatus },
      });
      const label = dayStatus === "full" ? "full day" : dayStatus === "half" ? "half day" : "absent";
      setInfo(`${displayName} closed as ${label} (${reason})`);
      setEmergencyTarget(null);
      void load(date);
    } catch (err) {
      const e = err as { body?: { error?: string; message?: string }; message?: string };
      setErr(e?.body?.message || e?.body?.error || e?.message || "Couldn't close attendance");
    } finally {
      setSavingOne(null);
    }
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

  // Shift change with explicit scope choice. Admin picks WHAT to
  // change shift to AND HOW LONG: just today (per-day override) or
  // permanently (updates employees.shift). Without forcing the
  // choice, every admin click defaulted to "today only" — which
  // meant a real permanent move had to be done by editing the
  // employee profile elsewhere (slow, hidden).
  //
  // Backend wiring:
  //   - mode "today"      → POST /employees/:id/shift-override
  //   - mode "permanent"  → PATCH /employees/:id  (shift field)
  //
  // For permanent: also clears the for-this-date override row so
  // the new permanent value takes effect immediately (otherwise
  // today's display would still show the old override winning).
  async function changeShift(
    empId: number,
    newShift: string,
    mode: "today" | "range" | "permanent",
    rangeFrom?: string,
    rangeTo?: string,
  ) {
    setSavingOne(empId);
    setErr(null);
    setInfo(null);
    try {
      if (mode === "today") {
        await api(`/employees/${empId}/shift-override`, {
          method: "POST",
          body: { date, shift: newShift },
        });
        setInfo(
          `Shift changed for ${formatIndianDate(date)} only — reverts to default tomorrow.`,
        );
      } else if (mode === "range") {
        // Cover shift across multiple days. Iterate from-to inclusive
        // and POST one shift_override per date. After the range ends,
        // the employee falls back to their permanent default
        // automatically (because no overrides exist past the to-date).
        if (!rangeFrom || !rangeTo) {
          throw new Error("Pick both from and to dates.");
        }
        if (rangeFrom > rangeTo) {
          throw new Error("'From' must be on or before 'To'.");
        }
        const dates: string[] = [];
        for (
          let d = new Date(rangeFrom);
          d <= new Date(rangeTo);
          d.setDate(d.getDate() + 1)
        ) {
          const m = String(d.getMonth() + 1).padStart(2, "0");
          const day = String(d.getDate()).padStart(2, "0");
          dates.push(`${d.getFullYear()}-${m}-${day}`);
        }
        // Fire sequentially so backend conflicts (existing override
        // on a given date) don't fail the whole batch — upserts
        // happen because shift_overrides has a unique (emp, date)
        // index that Postgres will reject; we catch+ignore so the
        // remaining dates still go through.
        let ok = 0;
        let failed: string[] = [];
        for (const d of dates) {
          try {
            await api(`/employees/${empId}/shift-override`, {
              method: "POST",
              body: { date: d, shift: newShift },
            });
            ok += 1;
          } catch {
            failed.push(d);
          }
        }
        const failNote =
          failed.length === 0
            ? ""
            : ` (${failed.length} already had an override and were skipped)`;
        setInfo(
          `Shift set for ${ok} day(s): ${formatIndianDate(rangeFrom)} → ${formatIndianDate(rangeTo)}${failNote}. Reverts to default after the range.`,
        );
      } else {
        // Drop any override for this date first, then update the
        // permanent default. Order matters: if override remains, the
        // UI's effective_shift resolution returns the override, not
        // the new default, confusing the admin into thinking the
        // change didn't take.
        try {
          await api(
            `/employees/${empId}/shift-override?date=${encodeURIComponent(date)}`,
            { method: "DELETE" },
          );
        } catch {
          // No override existed — that's fine, ignore.
        }
        await api(`/employees/${empId}`, {
          method: "PATCH",
          body: { shift: newShift },
        });
        setInfo(
          `Permanent shift updated. From today onwards everything follows the new shift — snapshots, late cutoffs, auto-checkout, reminders. Change it again anytime.`,
        );
      }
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
      half:
        group.filter(
          (e) => e.status === "half_day" || e.status === "pending_half_leave"
        ).length,
      // Split pending (late check-in awaiting admin) from no_record
      // (no log at all). Both block payroll but they're different
      // problems — admin should see both numbers separately.
      pending: group.filter((e) => e.status === "pending_review").length,
      // Pending LEAVE (filed in advance, awaiting approval) is shown
      // separately from pending REVIEW (late check-in awaiting decision)
      // so admin doesn't confuse the two. A pending leave means the
      // employee asked to be off — admin needs to approve or reject.
      pendingLeave: group.filter(
        (e) =>
          e.status === "pending_leave" || e.status === "pending_half_leave"
      ).length,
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
      {/* HR sees the same page but read-only — no Present/Half/Absent
          buttons. Banner makes the limit obvious so they don't think
          something is broken when buttons don't appear. */}
      {readOnly && (
        <div className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/70 dark:bg-indigo-950/40 px-4 py-3 text-[13px] text-indigo-900 dark:text-indigo-200 flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" strokeWidth={2} />
          <div>
            <div className="font-semibold">View-only mode</div>
            <p className="mt-0.5 text-xs text-indigo-700 dark:text-indigo-300">
              You can see everyone&apos;s attendance and the late-coming report,
              but marking Present / Half / Absent is reserved for admins. Ask the owner if you need a change.
            </p>
          </div>
        </div>
      )}

      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            Daily attendance
            {date === todayIso() && (
              <span
                title="Auto-refreshes every 10 seconds — no need to F5"
                className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-700 dark:text-emerald-300"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                </span>
                Live
              </span>
            )}
          </span>
        }
        subtitle="Bird's-eye view of your teams."
        right={
          <div className="flex items-center gap-2 flex-wrap">
            {/* Date + Today live inside one bordered pill so they read
                as one control. Today disables itself when already on
                today's date so the button visibly tells you it has no
                effect. */}
            <div className="inline-flex items-stretch rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                title="Pick a date"
                className="h-9 px-3 text-[13px] bg-transparent focus:outline-none focus:bg-slate-50 dark:focus:bg-slate-800"
              />
              <button
                onClick={() => setDate(todayIso())}
                disabled={date === todayIso()}
                className="h-9 border-l border-slate-300 dark:border-slate-700 px-3 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Today
              </button>
            </div>
            <Link
              href="/admin/holidays"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Palmtree className="h-4 w-4 text-slate-400" strokeWidth={2} />
              Holidays
            </Link>
            <ExportMenu currentDate={date} canEdit={!readOnly} />
          </div>
        }
      />

      {/* Pending late check-in reviews */}
      {pending.length > 0 && (
        <section className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4">
          <h2 className="inline-flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
            <TriangleAlert className="h-4 w-4" strokeWidth={2} />
            Late check-ins — needs your decision ({pending.length})
          </h2>
          <p className="mt-1 text-xs text-amber-800/70 dark:text-amber-300/70">
            These employees checked in after their shift window. Review the reason
            and decide: full day, half day, or absent.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {pending.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3"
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
                    <div className="h-20 w-20 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-700" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="truncate text-[13px] font-medium text-slate-900 dark:text-slate-100">
                        {p.employee_name || p.employee_code}
                      </span>
                      <span className="text-[10px] uppercase tracking-wider text-slate-500">
                        {shiftLabel(p.shift)}
                      </span>
                      {/* How late the employee was — calculated against the
                          shift's official cutoff. Helps admin decide:
                          a 5-min delay is different from a 2-hour one. */}
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                        <Clock className="h-3 w-3" strokeWidth={2} /> {lateBy(p.check_in_at, p.shift, shifts)} late
                      </span>
                    </div>
                    <div className="mt-1 text-[13px] text-slate-700 dark:text-slate-300">
                      Checked in at{" "}
                      <span className="font-semibold">
                        {new Date(p.check_in_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>{" "}
                      <span className="text-slate-500">
                        · {formatIndianDate(p.work_date)}
                      </span>
                    </div>
                    <div className="mt-1 text-[13px] text-slate-700 dark:text-slate-300">
                      <span className="text-slate-500">Reason: </span>
                      <span className="font-medium">{p.late_reason || "—"}</span>
                    </div>
                    {p.latitude != null && p.longitude != null && (
                      <a
                        href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        <MapPin className="h-3.5 w-3.5" strokeWidth={2} /> View location on map
                      </a>
                    )}
                  </div>
                </div>

                {/* Late-review decision buttons. Hidden for HR
                    (read-only) — they can see the queue + reasons
                    + map link, but only admins/owners decide. */}
                {!readOnly && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <button
                      onClick={() => decide(p.id, "approved")}
                      disabled={reviewing === p.id}
                      className="inline-flex items-center justify-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" strokeWidth={2} /> Full day
                    </button>
                    <button
                      onClick={() => decide(p.id, "half_day")}
                      disabled={reviewing === p.id}
                      className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 disabled:opacity-50"
                    >
                      Half day
                    </button>
                    <button
                      onClick={() => decide(p.id, "absent")}
                      disabled={reviewing === p.id}
                      className="inline-flex items-center justify-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2} /> Absent
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Each shift = tile (header) + section (rows) in one connected
          column. On desktop they sit side-by-side in 4 columns. */}

      {info && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {info}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {loading ? (
        <DailyAttendanceSkeleton />
      ) : (
        <>
          {/* Shift management moved to its own page (2026-05-18) to
              avoid the "team" terminology collision with /admin/teams
              (which are organisational departments, not timings).
              Keep this page focused on the daily roll-call. */}
          <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2 flex-wrap">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300">
                <Settings2 className="h-3.5 w-3.5" strokeWidth={2} />
              </span>
              <span className="text-[13px] font-medium text-slate-800 dark:text-slate-200">
                {shifts.length} shift{shifts.length === 1 ? "" : "s"} configured
              </span>
              {shifts.length > 0 && (
                <span className="hidden sm:inline-flex items-center flex-wrap gap-1 text-xs text-slate-500">
                  {shifts.map((s, i) => (
                    <span key={s.id} className="inline-flex items-center gap-1">
                      {i > 0 && <span aria-hidden className="text-slate-300 dark:text-slate-600">·</span>}
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-slate-700 dark:text-slate-300">
                        {s.name}
                      </span>
                    </span>
                  ))}
                </span>
              )}
            </div>
            <Link
              href="/admin/shifts"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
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
                  onEmergencyCheckout={emergencyCheckout}
                  onClearMark={clearMark}
                  onChangeShift={changeShift}
                  onClearShiftOverride={clearShiftOverride}
                  savingId={savingOne}
                  touched={touched}
                  readOnly={readOnly}
                  shiftRow={s}
                />
              );
            })}
            {orphans.length > 0 && (
              <ShiftColumn
                key="__orphans"
                title="Other / unassigned"
                emoji=""
                shiftKey="__orphans"
                count={orphansCount}
                entries={orphans}
                edits={edits}
                isPast={date < todayIso()}
                date={date}
                onStatus={setStatus}
                onReason={setReason}
                onSaveOne={saveOne}
                onEmergencyCheckout={emergencyCheckout}
                  onClearMark={clearMark}
                onChangeShift={changeShift}
                onClearShiftOverride={clearShiftOverride}
                savingId={savingOne}
                touched={touched}
                readOnly={readOnly}
                shiftRow={null}
              />
            )}
          </div>
        </>
      )}

      {/* Emergency checkout reason modal — shown when admin clicks
          the "🆘 Emergency checkout" button on a row. Mandatory reason
          (chips + free text). The reason is stored in
          attendance_logs.emergency_checkout_reason so the employee's
          attendance history table can render a "🆘 admin closed"
          chip with the reason as a tooltip. */}
      {emergencyTarget && (
        <EmergencyCheckoutModal
          displayName={emergencyTarget.displayName}
          submitting={savingOne === emergencyTarget.empId}
          onCancel={() => setEmergencyTarget(null)}
          onSubmit={submitEmergencyCheckout}
        />
      )}

    </div>
  );
}

function EmergencyCheckoutModal({
  displayName,
  submitting,
  onCancel,
  onSubmit,
}: {
  displayName: string;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (reason: string, dayStatus: "full" | "half" | "absent") => void;
}) {
  // Pre-set chips cover the 90% of real-world "why was this closed
  // by admin" cases. "Other" reveals a free-text input. Owner has
  // to pick a reason to submit (no implicit default) — that's the
  // whole point per Divya 2026-06-08.
  // Trimmed 2026-06-08 to the three categories that actually matter
  // for payroll triage. "Left without tapping" / "Phone issue" /
  // "Shift ended early" all collapse into "Emergency issue" — the
  // day_status picker below decides how the day counts, the reason
  // is just the audit trail.
  const CHIPS = ["Forgot to tap out", "Emergency issue", "Other"];
  const [chip, setChip] = useState<string>(CHIPS[0]);
  const [other, setOther] = useState("");
  // How this row should count for payroll. Default = "full" (most
  // common: employee worked, just forgot the tap). Per Himanshu
  // 2026-06-08 — admin needs explicit control over the day's value
  // since "forgot to tap" sometimes hides "left after 2 hours and
  // never came back".
  const [dayStatus, setDayStatus] = useState<"full" | "half" | "absent">("full");

  const reason =
    chip === "Other"
      ? other.trim()
      : chip + (other.trim() ? ` — ${other.trim()}` : "");
  const canSubmit = chip !== "Other" || other.trim().length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
        <div>
          <h3 className="inline-flex items-center gap-1.5 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            <TriangleAlert className="h-4 w-4 text-amber-500" strokeWidth={2} /> Emergency checkout
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Closing {displayName}&apos;s attendance now. Pick a reason + how
            this day should count for payroll. Both get stored on the row
            and shown in their attendance history.
          </p>
        </div>

        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Why
          </div>
          {/* Uniform 3-col grid — three reason categories in one tidy
              row. Trimmed from 5 chips on 2026-06-08; "emergency issue"
              now covers the three middle cases that used to be
              separate (left without tapping / phone or kiosk issue /
              shift ended early). */}
          <div className="grid grid-cols-3 gap-1.5">
            {CHIPS.map((c) => {
              const active = chip === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setChip(c)}
                  className={`rounded-lg border px-3 py-2 text-xs text-center transition ${
                    active
                      ? "border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 font-medium"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {chip === "Other" ? (
              <>
                Tell us more <span className="text-rose-500">*required</span>
              </>
            ) : (
              "Add a note (optional)"
            )}
          </span>
          <input
            type="text"
            autoFocus
            value={other}
            onChange={(e) => setOther(e.target.value)}
            placeholder={
              chip === "Other"
                ? "What happened? (required)"
                : "Anything else admin should know"
            }
            className={`mt-1 w-full rounded-lg border bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none ${
              chip === "Other" && other.trim().length === 0
                ? "border-rose-400 focus:border-rose-500"
                : "border-slate-300 dark:border-slate-700 focus:border-amber-500"
            }`}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSubmit && !submitting) onSubmit(reason, dayStatus);
            }}
          />
        </label>

        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            How should this day count?
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <DayStatusBtn
              label="Full day"
              hint="Paid in full"
              color="emerald"
              active={dayStatus === "full"}
              onClick={() => setDayStatus("full")}
            />
            <DayStatusBtn
              label="Half day"
              hint="Half-credit"
              color="amber"
              active={dayStatus === "half"}
              onClick={() => setDayStatus("half")}
            />
            <DayStatusBtn
              label="Absent"
              hint="Don&apos;t count"
              color="rose"
              active={dayStatus === "absent"}
              onClick={() => setDayStatus("absent")}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={submitting}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={() => onSubmit(reason, dayStatus)}
            disabled={!canSubmit || submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-[13px] font-medium text-white hover:bg-amber-400 disabled:opacity-60"
          >
            <TriangleAlert className="h-4 w-4" strokeWidth={2} /> {submitting ? "Closing…" : "Close attendance"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DayStatusBtn({
  label,
  hint,
  color,
  active,
  onClick,
}: {
  label: string;
  hint: string;
  color: "emerald" | "amber" | "rose";
  active: boolean;
  onClick: () => void;
}) {
  const palette: Record<string, { active: string; idle: string }> = {
    emerald: {
      active:
        "border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200",
      idle:
        "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40",
    },
    amber: {
      active:
        "border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200",
      idle:
        "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-amber-950/40",
    },
    rose: {
      active:
        "border-rose-400 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200",
      idle:
        "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40",
    },
  };
  const cls = active ? palette[color].active : palette[color].idle;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-2 py-2 text-xs font-medium transition ${cls}`}
    >
      <div>{label}</div>
      <div className="mt-0.5 text-[10px] opacity-70">{hint}</div>
    </button>
  );
}

// TeamTimingsPanel removed 2026-05-18 — shift CRUD lives on /admin/shifts now.
// This file only reads /shifts via loadShifts().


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
    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
      {label}
      <input
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-sm text-slate-800 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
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
  // Force-checkout when an employee tapped IN but didn't tap OUT.
  // Optional — HR / read-only view passes undefined.
  onEmergencyCheckout?: (empId: number, displayName: string) => void;
  onClearMark?: (empId: number, displayName: string) => void;
  onChangeShift: (
    empId: number,
    newShift: string,
    mode: "today" | "range" | "permanent",
    rangeFrom?: string,
    rangeTo?: string,
  ) => void;
  onClearShiftOverride?: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
  shiftRow: Shift | null;
  // Threaded down from DailyAttendancePage. When true, hides
  // mutation affordances (Present/Half/Absent buttons, per-row
  // Save, ShiftChangeButton). Used for HR who can view but not
  // mark. Added 2026-05-26.
  readOnly: boolean;
}) {
  const { title, count, shiftRow, shiftKey } = props;
  const isOrphans = shiftKey === "__orphans";

  // Cutoffs surfaced under the headline count so admin doesn't have
  // to scroll to the settings panel just to remind themselves "what
  // was the late cutoff for Tech today?". Falls back to "—" for the
  // synthetic "Other / unassigned" column where there's no Shift row.
  const startTime = shiftRow ? formatHHMM(shiftRow.start_time) : "—";
  const lateAfterTime = shiftRow ? formatHHMM(shiftRow.late_after_time) : "—";
  const endTime = shiftRow ? formatHHMM(shiftRow.end_time) : "—";

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Static header — just a summary, not clickable */}
      <div className="w-full px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          {isOrphans && <Users className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />}
          {title}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {count.present}/{count.total}
        </div>
        {/* Shift cutoffs — quick reference so admin sees "what counts
            as late for this team today" without opening the settings
            panel. Edit values via the panel at the top of the page. */}
        <div className="mt-0.5 text-[11px] text-slate-500">
          <span className="font-medium text-slate-700 dark:text-slate-300">{startTime}</span>
          {" → "}
          <span className="font-medium text-slate-700 dark:text-slate-300">{endTime}</span>
          {" · late after "}
          <span className="font-medium text-slate-700 dark:text-slate-300">{lateAfterTime}</span>
        </div>
        {/* Breakdown reflects DB state. Pending = late check-in awaiting
            admin review; not marked = no log at all. They block payroll
            for different reasons so they're shown separately. Zeros are
            hidden so the header stays clean.
            Chips are interleaved with `·` separators only between
            visible items — earlier the second-onwards branches each
            prefixed " · " unconditionally, so when absent=0 but
            pending>0 you got "· 4 not marked" with an orphaned dot. */}
        <div className="mt-1 text-[13px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {(() => {
            const chips: React.ReactNode[] = [];
            if (count.absent > 0) {
              chips.push(
                <span key="absent">
                  <span className="font-medium text-rose-700 dark:text-rose-300">{count.absent}</span> absent
                </span>
              );
            }
            if (count.half > 0) {
              chips.push(
                <span key="half">
                  <span className="font-medium text-amber-700 dark:text-amber-300">{count.half}</span> half
                </span>
              );
            }
            if (count.pending > 0) {
              chips.push(
                <span key="pending">
                  <span className="font-medium text-amber-700 dark:text-amber-300">{count.pending}</span> pending
                </span>
              );
            }
            if (count.notMarked > 0) {
              chips.push(
                <span key="notmarked">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{count.notMarked}</span> not marked
                </span>
              );
            }
            if (chips.length === 0) {
              return (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-medium">
                  <Check className="h-3.5 w-3.5" strokeWidth={2} /> All present
                </span>
              );
            }
            return chips.flatMap((c, i) =>
              i === 0 ? [c] : [<span key={`sep-${i}`} aria-hidden className="text-slate-400 dark:text-slate-600">·</span>, c]
            );
          })()}
        </div>
      </div>

      {/* Rows live inside the same card, directly below the header */}
      {props.entries.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400 dark:text-slate-500">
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
  onEmergencyCheckout,
  onClearMark,
  onChangeShift,
  onClearShiftOverride,
  savingId,
  touched,
  readOnly,
}: {
  entries: RollCallEntry[];
  edits: Record<number, Edit>;
  isPast: boolean;
  date: string;
  onStatus: (empId: number, status: Status) => void;
  onReason: (empId: number, reason: string) => void;
  onSaveOne: (empId: number) => void;
  // Optional: when provided, rows where the employee tapped IN but
  // didn't tap OUT show a "🆘 Force checkout" button. HR view is
  // read-only and passes undefined.
  onEmergencyCheckout?: (empId: number, displayName: string) => void;
  onClearMark?: (empId: number, displayName: string) => void;
  onChangeShift: (
    empId: number,
    newShift: string,
    mode: "today" | "range" | "permanent",
    rangeFrom?: string,
    rangeTo?: string,
  ) => void;
  onClearShiftOverride?: (empId: number) => void;
  savingId: number | null;
  touched: Set<number>;
  readOnly: boolean;
}) {
  return (
    <ul className="space-y-2 p-3">
      {entries.map((e) => {
        const ed = edits[e.employee_id] ?? { status: e.status, reason: e.reason ?? "" };
        const isTouched = touched.has(e.employee_id);
        return (
          <li
            key={e.employee_id}
            className={`rounded-lg border p-3 transition ${
              isTouched
                ? "border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40"
                : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40"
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
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 truncate text-[13px]"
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
                      e.check_in_selfie_url ? (
                        <span className="text-xs text-emerald-700 dark:text-emerald-300 whitespace-nowrap inline-flex items-center gap-1">
                          <Check className="h-3 w-3" strokeWidth={2} />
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
                              className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800"
                              onClick={(ev) => ev.stopPropagation()}
                            >
                              <MapPin className="h-3 w-3" strokeWidth={2} />
                            </a>
                          )}
                        </span>
                      ) : (
                        // Admin-marked row (no selfie). The 9:30 IST in
                        // check_in_at is a synthetic placeholder used by
                        // sync_attendance_log! — not a real time. Instead
                        // show when admin actually clicked Present, using
                        // log_inserted_at.
                        <span className="text-xs whitespace-nowrap inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-400">
                          <span className="uppercase tracking-wide font-semibold">
                            admin-marked
                          </span>
                          {e.log_inserted_at && (
                            <span className="font-normal">
                              · marked at{" "}
                              {new Date(e.log_inserted_at).toLocaleTimeString("en-IN", {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </span>
                          )}
                        </span>
                      )
                    )}
                    {e.source === "log" && e.status === "absent" && (
                      <span className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                        marked absent
                      </span>
                    )}
                    {e.source === "leave" &&
                      e.status !== "pending_leave" &&
                      e.status !== "pending_half_leave" && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 dark:bg-sky-950/40 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300 whitespace-nowrap">
                          <Plane className="h-3 w-3" strokeWidth={2} /> leave
                        </span>
                      )}
                    {/* Pending leave (filed but not yet approved by admin).
                        Distinct from pending REVIEW (late check-in) — this
                        is "employee asked for the day off, you haven't
                        decided yet". Renders amber so admin sees it's
                        actionable, not a no-show. */}
                    {(e.status === "pending_leave" ||
                      e.status === "pending_half_leave") && (
                      <span
                        className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300 inline-flex items-center gap-1"
                        title="Leave applied for this date — awaiting your approval. Employee can still check in if they decide to work."
                      >
                        <Plane className="h-3 w-3" strokeWidth={2} />
                        {e.status === "pending_half_leave"
                          ? "pending half-leave"
                          : "pending leave"}
                      </span>
                    )}
                    {e.status === "pending_review" && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                        <Clock className="h-3 w-3" strokeWidth={2} /> pending review
                      </span>
                    )}
                    {e.status === "no_record" && isPast && (
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                        no record
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-slate-500 truncate flex-wrap">
                    <span className="font-mono">{e.employee_code}</span>
                    {/* Shift change — opens a small modal forcing
                        admin to choose Today-only (override row) or
                        Permanently (update employees.shift). The new
                        choice propagates through shift_for_date/2 to
                        snapshots, late detection, auto-checkout, and
                        checkout reminders. */}
                    {(e.shift === "morning" || e.shift === "evening") && (
                      <ShiftChangeButton
                        currentShift={e.shift}
                        defaultShift={e.default_shift}
                        employeeName={firstName(e.name) || e.employee_code}
                        date={date}
                        disabled={savingId === e.employee_id}
                        onApply={(newShift, mode, from, to) =>
                          onChangeShift(e.employee_id, newShift, mode, from, to)
                        }
                      />
                    )}
                    {/* Override indicator — make it obvious that this
                        person's shift today is NOT their default, so
                        admin doesn't think the change was permanent. */}
                    {e.shift_overridden && e.default_shift && (
                      <span
                        className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300"
                        title={`Default shift is ${shiftLabel(e.default_shift)} — override applies only to ${formatIndianDate(date)}`}
                      >
                        today only · default {e.default_shift === "morning" ? "AM" : "PM"}
                      </span>
                    )}
                    {e.shift_overridden && (
                      <button
                        type="button"
                        onClick={() => onClearShiftOverride?.(e.employee_id)}
                        disabled={savingId === e.employee_id}
                        className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                        title={`Remove the override — ${firstName(e.name) || e.employee_code} goes back to ${shiftLabel(e.default_shift || e.shift)} on ${formatIndianDate(date)}`}
                      >
                        <X className="h-3 w-3" strokeWidth={2} /> revert
                      </button>
                    )}
                    {!readOnly && onClearMark && e.source === "log" &&
                      e.shift !== "tech" && e.shift !== "ops" && (
                      <button
                        type="button"
                        onClick={() =>
                          onClearMark(
                            e.employee_id,
                            e.name || e.employee_code || "this employee"
                          )
                        }
                        disabled={savingId === e.employee_id}
                        className="inline-flex items-center gap-0.5 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-900/40 disabled:opacity-50"
                        title="Clear mark — reset to un-marked (not present / half / absent)"
                      >
                        <X className="h-3 w-3" strokeWidth={2} /> clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* HR sees the same row but no action buttons —
                  status is displayed read-only via the row's status
                  badge / time stamp. Admins/owners see the trio
                  below to mark Present / Half / Absent. */}
              {!readOnly && (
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
              )}

              {/* Emergency check-out — only when the employee REALLY
                  tapped IN (selfie present) but didn't tap OUT yet.
                  Owner can close their attendance retroactively.
                  Hidden for:
                    • HR (readOnly)
                    • Leave rows (source=leave → no check_in_at)
                    • No-record rows (source=none → no check_in_at)
                    • Already-closed rows (check_out_at present)
                    • Absent rows (admin voided the day)
                    • Admin-marked Present (no real tap → no selfie)
                  Per Himanshu 2026-06-08 — no point showing it when
                  there's nothing to close. */}
              {!readOnly &&
                onEmergencyCheckout &&
                e.source === "log" &&
                e.check_in_at &&
                !e.check_out_at &&
                e.check_in_selfie_url &&
                e.status !== "absent" &&
                !e.leave_request_id && (
                  <button
                    type="button"
                    onClick={() =>
                      onEmergencyCheckout(
                        e.employee_id,
                        e.name || e.employee_code || "this employee"
                      )
                    }
                    disabled={savingId === e.employee_id}
                    className="mt-1.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-60"
                    title="Close attendance now (employee forgot to tap out)"
                  >
                    <TriangleAlert className="h-3.5 w-3.5" strokeWidth={2} /> Emergency checkout
                  </button>
                )}

              {/* Reason field appears only after admin picks Absent or Half.
                  Auto-save fired on the status click — the input is here
                  so admin can optionally annotate after the fact, and
                  blurring/Enter saves the reason via onSaveOne. */}
              {!readOnly &&
                isTouched &&
                (ed.status === "absent" || ed.status === "half_day") && (
                  <input
                    value={ed.reason}
                    onChange={(ev) => onReason(e.employee_id, ev.target.value)}
                    onBlur={() => onSaveOne(e.employee_id)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter") onSaveOne(e.employee_id);
                    }}
                    placeholder="Reason (optional) — e.g. Sick, Personal"
                    className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-800 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                )}

              {savingId === e.employee_id && (
                <div className="mt-1 text-xs text-slate-500">Saving…</div>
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
  onEmergencyCheckout,
  onClearMark,
  savingId,
  touched,
  readOnly,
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
  // Force-checkout for an employee who tapped IN but didn't tap OUT.
  // Receives empId + display name so the confirm prompt can refer to
  // them by name. Optional — HR view doesn't render the button.
  onEmergencyCheckout?: (empId: number, displayName: string) => void;
  onClearMark?: (empId: number, displayName: string) => void;
  savingId: number | null;
  touched: Set<number>;
  // HR view-only — hides action buttons / inputs / per-row Save.
  readOnly: boolean;
}) {
  if (entries.length === 0) return null;
  // Header (title + count pills) lives in the top tile row now, so this
  // section is just the employee cards stacked vertically.
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">

      <ul className="space-y-2">
        {entries.map((e) => {
          const ed = edits[e.employee_id] ?? { status: e.status, reason: e.reason ?? "" };
          const isTouched = touched.has(e.employee_id);
          return (
            <li
              key={e.employee_id}
              className={`rounded-lg border p-3 transition ${
                isTouched
                  ? "border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40"
                  : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40"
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
                        className="font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 truncate text-[13px]"
                      >
                        {firstName(e.name) || e.employee_code}
                      </Link>
                      {/* Suppress the green check + time when admin
                          marked the row Absent — see the parallel
                          comment in the wide-layout row above. Also
                          surface "admin-marked" pill when there's no
                          selfie (synthetic 9:30 IST placeholder, not
                          a real check-in). */}
                      {e.source === "log" && e.check_in_at && e.status !== "absent" && (
                        e.check_in_selfie_url ? (
                          <span className="text-xs text-emerald-700 dark:text-emerald-300 whitespace-nowrap inline-flex items-center gap-1">
                            <Check className="h-3 w-3" strokeWidth={2} />
                            {new Date(e.check_in_at).toLocaleTimeString("en-IN", {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        ) : (
                          <span className="text-xs whitespace-nowrap rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-400">
                            <span className="uppercase tracking-wide font-semibold">
                              admin-marked
                            </span>
                            {e.log_inserted_at && (
                              <span className="ml-1 font-normal">
                                ·{" "}
                                {new Date(e.log_inserted_at).toLocaleTimeString("en-IN", {
                                  hour: "numeric",
                                  minute: "2-digit",
                                })}
                              </span>
                            )}
                          </span>
                        )
                      )}
                      {e.source === "log" && e.status === "absent" && (
                        <span className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                          marked absent
                        </span>
                      )}
                      {e.source === "leave" &&
                        e.status !== "pending_leave" &&
                        e.status !== "pending_half_leave" && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 dark:bg-sky-950/40 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300 whitespace-nowrap">
                            <Plane className="h-3 w-3" strokeWidth={2} /> leave
                          </span>
                        )}
                      {(e.status === "pending_leave" ||
                        e.status === "pending_half_leave") && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
                          title="Leave applied — awaiting your approval. Employee can still check in if they decide to work."
                        >
                          <Plane className="h-3 w-3" strokeWidth={2} />
                          {e.status === "pending_half_leave"
                            ? "pending half-leave"
                            : "pending leave"}
                        </span>
                      )}
                      {e.status === "pending_review" && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                          <Clock className="h-3 w-3" strokeWidth={2} /> pending review
                        </span>
                      )}
                      {e.status === "no_record" && isPast && (
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                          no record
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono truncate">
                      {e.employee_code}
                    </div>
                  </div>
                </div>

                {/* Action buttons row — admins/owners only. HR sees
                    the same row without these (read-only view). */}
                {!readOnly && (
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
                )}
              </div>

              {!readOnly &&
                touched.has(e.employee_id) &&
                (ed.status === "absent" || ed.status === "half_day") && (
                  <input
                    value={ed.reason}
                    onChange={(ev) => onReason(e.employee_id, ev.target.value)}
                    placeholder="Reason (optional) — e.g. Sick, Personal, Half day morning"
                    className="mt-2 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-800 dark:text-slate-200 focus:border-indigo-500 focus:outline-none"
                  />
                )}

              {!readOnly && touched.has(e.employee_id) && (
                <button
                  type="button"
                  onClick={() => onSaveOne(e.employee_id)}
                  disabled={savingId === e.employee_id}
                  className="mt-2 w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
                >
                  {savingId === e.employee_id ? "Saving…" : "Save"}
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
        className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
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
    "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300",
    "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300",
    "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    "bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
    "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300",
  ];
  // Stable hash → palette index
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const palette = palettes[hash % palettes.length];

  return (
    <div
      className={`h-10 w-10 shrink-0 rounded-full flex items-center justify-center text-[12px] font-semibold ring-1 ring-slate-200 dark:ring-slate-700 ${palette}`}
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
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-slate-400 dark:text-slate-500">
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
      ? "bg-emerald-600 text-white border-emerald-600"
      : "border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300",
    amber: active
      ? "bg-amber-500 text-white border-amber-500"
      : "border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300",
    rose: active
      ? "bg-rose-600 text-white border-rose-600"
      : "border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-rose-500 hover:text-rose-700 dark:hover:text-rose-300",
  }[color];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md border py-1.5 text-xs font-medium transition ${palette}`}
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
    ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 ring-2 ring-indigo-300"
    : tone === "amber"
      ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
      : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200";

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
    <div className="border-t border-slate-100 dark:border-slate-800/60 first:border-t-0 px-4 py-2">
      <div className="text-[13px] font-medium text-slate-800 dark:text-slate-200">{label}</div>
      <div className="text-xs text-slate-500">{from} → {to}</div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onDownload(from, to, "summary")}
          title="One row per employee with totals — Save as PDF"
          className="inline-flex items-center justify-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70"
        >
          <FileText className="h-3.5 w-3.5" strokeWidth={2} /> Summary PDF
        </button>
        <button
          type="button"
          onClick={() => onDownload(from, to, "detail")}
          title="One row per employee per day — Save as PDF"
          className="inline-flex items-center justify-center gap-1 rounded-md bg-indigo-50 dark:bg-indigo-950/40 px-2 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70"
        >
          <FileText className="h-3.5 w-3.5" strokeWidth={2} /> Daily detail PDF
        </button>
      </div>
    </div>
  );
}

// Download attendance CSV for various windows: this week, this month,
// previous month, or a custom range. Hits /admin/attendance/export.csv
// with the appropriate from/to params and triggers a browser download
// with an auth header (so the CSV stays behind login).
function ExportMenu({ currentDate, canEdit }: { currentDate: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  // In-app (React) attendance preview — see ./attendance-preview.
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMeta, setPreviewMeta] = useState<{ from: string; to: string } | null>(
    null,
  );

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
  // Opens the in-app preview (the modal fetches report.json + renders
  // the editable summary). flavor is no longer needed — the native
  // preview shows the summary with per-employee drill-in for CRUD.
  function download(from: string, to: string, _flavor: "detail" | "summary" = "summary") {
    setBusy(true);
    setPreviewMeta({ from, to });
    setPreviewOpen(true);
    setOpen(false);
    setBusy(false);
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
        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        disabled={busy}
      >
        <Download className="h-4 w-4" strokeWidth={2} />
        {busy ? "Loading…" : "Preview attendance"}
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg">
          {/* Custom range comes FIRST per Divya — most monthly reviews
              use specific from/to dates, not a preset range. */}
          <div className="bg-slate-50 dark:bg-slate-900/60 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Custom range
          </div>
          <div className="px-4 py-3 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs text-slate-500">
                From
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-0.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
                />
              </label>
              <label className="block text-xs text-slate-500">
                To
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="mt-0.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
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
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={2} /> Summary PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  if (customFrom && customTo) download(customFrom, customTo, "detail");
                }}
                disabled={!customFrom || !customTo}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={2} /> Daily detail PDF
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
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

      {previewOpen && previewMeta && (
        <AttendancePreviewModal
          from={previewMeta.from}
          to={previewMeta.to}
          canEdit={canEdit}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
}

// Inline shift-change button + modal. Forces the admin to pick:
//   1. NEW SHIFT — Morning or Evening (kitchen team for now)
//   2. SCOPE — Today only / Custom range / Permanent
//
// Without forcing the choice, the previous AM/PM dropdown silently
// did today-only and admins kept being confused why permanent
// changes didn't carry forward across days. Now both options are
// explicit + each has a clear plain-language description.
function ShiftChangeButton({
  currentShift,
  defaultShift,
  employeeName,
  date,
  disabled,
  onApply,
}: {
  currentShift: "morning" | "evening" | "tech" | "ops";
  defaultShift?: "morning" | "evening" | "tech" | "ops";
  employeeName: string;
  date: string;
  disabled: boolean;
  onApply: (
    newShift: string,
    mode: "today" | "range" | "permanent",
    from?: string,
    to?: string,
  ) => void;
}) {
  const [open, setOpen] = useState(false);
  // Initial pick = current shift (no change yet). Admin has to
  // ACTIVELY click the other shift for the "Apply how?" section to
  // appear. This is progressive disclosure — if they didn't mean to
  // change anything, the modal doesn't bombard them with scope
  // questions; they just Cancel out.
  const [picked, setPicked] = useState<"morning" | "evening">(
    currentShift === "morning" ? "morning" : "evening",
  );
  const [mode, setMode] = useState<"today" | "range" | "permanent">("today");
  // For the custom-range option — default to today + 7 days.
  const [rangeFrom, setRangeFrom] = useState(date);
  const [rangeTo, setRangeTo] = useState("");

  // Reset state on open — same as current so "Apply how?" is hidden
  // until admin actually picks a different shift.
  useEffect(() => {
    if (open) {
      setPicked(currentShift === "morning" ? "morning" : "evening");
      setMode("today");
      setRangeFrom(date);
      const d = new Date(date);
      d.setDate(d.getDate() + 6);
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      setRangeTo(`${d.getFullYear()}-${m}-${day}`);
    }
  }, [open, currentShift, date]);

  const shiftWord = (s: string) =>
    s === "morning" ? "Morning" : s === "evening" ? "Evening" : s;

  // True only when the admin has actively picked a shift different
  // from the current one. Drives whether "Apply how?" + Apply
  // button are visible / enabled.
  const hasChange = picked !== currentShift;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        title={`Change shift for ${employeeName}`}
        className="inline-flex items-center gap-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
      >
        {shiftWord(currentShift)}
        <ChevronDown aria-hidden className="h-3 w-3 text-slate-400" strokeWidth={2} />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 p-5 shadow-xl sm:max-w-xl"
            onClick={(ev) => ev.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Change {employeeName}&apos;s shift
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Current: <b>{shiftWord(currentShift)}</b>
              {defaultShift && defaultShift !== currentShift && (
                <span className="ml-1 text-slate-500">
                  (default {shiftWord(defaultShift)})
                </span>
              )}
            </p>

            <div className="mt-4">
              <label className="text-xs font-medium uppercase tracking-wider text-slate-500">
                New shift
              </label>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setPicked("morning")}
                  className={`flex-1 rounded-lg border px-3 py-2 text-[13px] font-medium ${
                    picked === "morning"
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  Morning
                </button>
                <button
                  type="button"
                  onClick={() => setPicked("evening")}
                  className={`flex-1 rounded-lg border px-3 py-2 text-[13px] font-medium ${
                    picked === "evening"
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  Evening
                </button>
              </div>
            </div>

            {/* "Apply how?" only appears once admin has actively
                picked a different shift. Until then the modal looks
                lighter — admin who opened it by mistake can just
                Cancel without being asked to choose a scope. */}
            {hasChange && (
            <div className="mt-5">
              <label className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Apply how?
              </label>
              <div className="mt-2 space-y-2">
                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
                    mode === "today"
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <input
                    type="radio"
                    checked={mode === "today"}
                    onChange={() => setMode("today")}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 break-words">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                      Today only ({formatIndianDate(date)})
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Back to default tomorrow.
                    </div>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
                    mode === "range"
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <input
                    type="radio"
                    checked={mode === "range"}
                    onChange={() => setMode("range")}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 break-words">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                      Custom date range
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Cover shift for multiple days.
                    </div>
                    {mode === "range" && (
                      <div className="mt-2 flex items-center gap-2 text-xs">
                        <input
                          type="date"
                          value={rangeFrom}
                          onChange={(ev) => setRangeFrom(ev.target.value)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
                        />
                        <span className="text-slate-500">→</span>
                        <input
                          type="date"
                          value={rangeTo}
                          min={rangeFrom}
                          onChange={(ev) => setRangeTo(ev.target.value)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[13px] focus:border-indigo-500 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
                    mode === "permanent"
                      ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40"
                      : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  <input
                    type="radio"
                    checked={mode === "permanent"}
                    onChange={() => setMode("permanent")}
                    className="mt-1"
                  />
                  <div className="flex-1 min-w-0 break-words">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                      Permanently
                    </div>
                    <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Changes default shift from today.
                    </div>
                  </div>
                </label>
              </div>
            </div>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onApply(
                    picked,
                    mode,
                    mode === "range" ? rangeFrom : undefined,
                    mode === "range" ? rangeTo : undefined,
                  );
                  setOpen(false);
                }}
                disabled={
                  !hasChange ||
                  (mode === "range" && (!rangeFrom || !rangeTo || rangeFrom > rangeTo))
                }
                title={!hasChange ? "Pick a different shift first" : undefined}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Pulse-animated skeleton shown while /admin/attendance roll-call is
 * loading. Mirrors the real layout — shifts-configured strip + four
 * column cards each with a header tile + a handful of employee rows —
 * so the page doesn't flash blank → reflow when data lands.
 */
function DailyAttendanceSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded-md bg-slate-200 dark:bg-slate-800" />
          <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-800" />
        </div>
        <div className="h-9 w-32 rounded-lg bg-slate-200 dark:bg-slate-800" />
      </div>
      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
          >
            <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-3 space-y-2">
              <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-7 w-16 rounded bg-slate-200 dark:bg-slate-700" />
              <div className="h-3 w-32 rounded bg-slate-200 dark:bg-slate-700" />
            </div>
            <div className="divide-y divide-slate-200/60 dark:divide-slate-700/60">
              {[0, 1, 2].map((j) => (
                <div key={j} className="flex items-center gap-3 px-4 py-3">
                  <div className="h-9 w-9 shrink-0 rounded-full bg-slate-200 dark:bg-slate-700" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-2/3 rounded bg-slate-200 dark:bg-slate-700" />
                    <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-700" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
