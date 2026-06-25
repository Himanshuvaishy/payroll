"use client";

import { useEffect, useMemo, useState, FormEvent } from "react";
import {
  Check,
  X,
  Clock,
  CalendarDays,
  ClipboardList,
  Smartphone,
  Phone,
  RotateCcw,
  Hourglass,
  Plane,
  TriangleAlert,
} from "lucide-react";
import { api, type Employee, type Holiday, type LeaveRequest, type LeaveType, type LeaveUsage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDialog } from "@/components/ui/dialog";
import { checkInGreeting, checkOutGreeting } from "@/lib/greeting";
import { CheckCaptureModal } from "./check-capture";
import { LeaveRequestsTable } from "./admin-leaves";
import { DateRangeFilter } from "@/components/date-range-filter";
import { type DateRange, formatIndianDate, rangeForPreset } from "@/lib/dates";

type CheckMode = "in" | "out" | null;

type AttendanceLog = {
  id: number;
  check_in_at: string;
  check_out_at: string | null;
  work_date: string;
  hours: number | null;
  note?: string;
  review_status?: string | null;
  check_in_selfie_url?: string | null;
};

// A row is a SYNTHETIC admin-marked record (no real tap-in) when the
// review_status is "absent" and there is no check-in selfie path on
// file. Real personal/mobile check-ins always upload a selfie; the
// admin "Mark Absent" / "Mark Present" actions write a 9:30 IST
// check_in_at placeholder but no selfie. Surfacing that placeholder
// as a check-in time misleads the employee — they see "you checked
// in at 9:30 AM" for a day they never opened the app.
function isAdminAbsent(l: AttendanceLog): boolean {
  return (
    l.review_status === "absent" &&
    (!l.check_in_selfie_url || l.check_in_selfie_url === "")
  );
}

type OffDay = { reason: "weekly_off" | "company_holiday"; message: string };

type AttendanceStatus = {
  active: AttendanceLog | null;
  recent: AttendanceLog[];
  off_today?: OffDay | null;
  // Effective shift info for today. Renders a "Moved to evening
  // today" indigo banner when overridden_today is true so the
  // employee knows their cutoff changed.
  today_shift?: {
    shift: string;
    default_shift: string;
    overridden_today: boolean;
  } | null;
  // Kitchen team today? Backend flags this so we can SHORT-CIRCUIT
  // before opening the camera / GPS flow. Kitchen staff mark
  // attendance on the shared restaurant phone — the personal app
  // shows them a banner here instead of the Check-in button.
  must_use_kiosk?: boolean;
  must_use_kiosk_message?: string | null;
};

type MySummary = {
  date_of_joining: string;
  total_days_worked: number;
  total_half_days: number;
  total_leaves_taken: string;
  total_late_days: number;
  this_month: {
    // Trusted "present" — working days in the month so far minus
    // approved leaves minus admin-marked absences. Days without a
    // check-in still count as worked unless a leave was filed.
    present: number;
    // Raw count of attendance_log rows with status=approved,
    // surfaced in the tile info text so admins can spot under-using
    // teams without making the headline number look bad.
    present_checked_in?: number;
    working_days?: number;
    half_day: number;
    absent: number;
    pending_review: number;
    leave_days: string;
  };
};

export default function AttendancePage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";
  // Owner isn't on payroll (no personal check-in / summary / leave-apply).
  // HR (Om) sees the admin leave view but can only approve, not reject/delete.
  const isOwner = me?.role === "owner";
  const isHr = me?.role === "hr";

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [usage, setUsage] = useState<LeaveUsage[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [attendance, setAttendance] = useState<AttendanceStatus | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkMode, setCheckMode] = useState<CheckMode>(null);
  const [checkErr, setCheckErr] = useState<string | null>(null);
  const [needsReason, setNeedsReason] = useState(false);
  // Set when backend trips the 8-hour early-checkout gate. Carries the
  // exact hours-worked + required-hours numbers so the dialog can show
  // "You've worked 6.4h, minimum is 8h" instead of generic copy.
  const [earlyCheckoutInfo, setEarlyCheckoutInfo] = useState<{
    hours: number | null;
    required: number;
  } | null>(null);
  const [summary, setSummary] = useState<MySummary | null>(null);
  // Late check-in that needs admin review. Greeting (kind + name)
  // is carried through so the modal can render the friendly hello
  // INSIDE the warning header — see the embedded greeting banner.
  // Prior to 2026-05-25 we showed a standalone GreetingModal first
  // and queued the warning modal 2.7s later, but the greeting only
  // flashed for ~2s — easy to miss. Embedding guarantees it stays
  // visible as long as the warning is on screen.
  const [pendingReviewInfo, setPendingReviewInfo] = useState<{
    admins: { name: string | null; phone: string | null; email: string | null }[];
    kind: "in" | "out";
    name: string | null;
  } | null>(null);
  // Auto-marked half day (3+ hours past shift start). Same embedded-
  // greeting treatment as pendingReviewInfo above.
  const [autoHalfDayInfo, setAutoHalfDayInfo] = useState<{
    admins: { name: string | null; phone: string | null; email: string | null }[];
    kind: "in" | "out";
    name: string | null;
  } | null>(null);
  // Standalone happy-path greeting modal — only fires when there's
  // no auto_half_day / needs_review (i.e. the check-in went smoothly).
  // Auto-dismisses after ~2.5s.
  const [greeting, setGreeting] = useState<{
    kind: "in" | "out";
    name: string | null;
  } | null>(null);

  async function load() {
    const [r, t, h, a, u] = await Promise.all([
      api<{ data: LeaveRequest[] }>("/leave/requests"),
      api<{ data: LeaveType[] }>("/leave/types"),
      api<{ data: Holiday[] }>("/leave/holidays"),
      api<{ data: AttendanceStatus }>("/attendance/status").catch(() => ({ data: { active: null, recent: [], off_today: null } })),
      api<{ data: LeaveUsage[] }>("/leave/usage/me").catch(() => ({ data: [] as LeaveUsage[] })),
    ]);
    setRequests(r.data);
    setTypes(t.data);
    setHolidays(h.data);
    setAttendance(a.data);
    setUsage(u.data);
  }

  useEffect(() => {
    void load();
    // Resolve the signed-in employee's id, then fetch their summary stats.
    void api<{ data: Employee }>("/employees/me")
      .then(async (r) => {
        try {
          const p = await api<{
            data: {
              lifetime: {
                date_of_joining: string;
                total_days_worked: number;
                total_half_days: number;
                total_leaves_taken: string;
                total_late_days: number;
              };
              stats: {
                present: number;
                half_day: number;
                absent: number;
                pending_review: number;
                leave_days: string;
              };
            };
          }>(`/employees/${r.data.id}/profile`);
          setSummary({
            date_of_joining: p.data.lifetime.date_of_joining,
            total_days_worked: p.data.lifetime.total_days_worked,
            total_half_days: p.data.lifetime.total_half_days,
            total_leaves_taken: p.data.lifetime.total_leaves_taken,
            total_late_days: p.data.lifetime.total_late_days,
            this_month: p.data.stats,
          });
        } catch {
          setSummary(null);
        }
      })
      .catch(() => setSummary(null));
  }, []);

  async function submitCheck(
    kind: "in" | "out",
    selfie: Blob,
    coords: GeolocationCoordinates,
    reason?: string
  ) {
    setBusy(true);
    setCheckErr(null);
    try {
      const fd = new FormData();
      fd.append("selfie", selfie, `selfie-${kind}.jpg`);
      fd.append("latitude", String(coords.latitude));
      fd.append("longitude", String(coords.longitude));
      if (typeof coords.accuracy === "number") {
        fd.append("accuracy", String(coords.accuracy));
      }
      // Two different reason fields on the wire because the backend
      // treats them as semantically different:
      //   late_reason            — used at check-IN when the window
      //                             closed; admin reviews/approves later.
      //   early_checkout_reason  — used at check-OUT when 8h not yet
      //                             complete; logged + admin SMS, no
      //                             approval step (already happened).
      // The dialog collects a free-form string either way — the field
      // name is set here.
      if (reason) {
        if (kind === "in") {
          fd.append("late_reason", reason);
        } else {
          fd.append("early_checkout_reason", reason);
        }
      }
      const path = kind === "in" ? "/attendance/check-in" : "/attendance/check-out";
      const res = await api<{
        data: { review_status?: string };
        needs_review?: boolean;
        auto_half_day?: boolean;
        admins?: { name: string | null; phone: string | null; email: string | null }[];
      }>(path, { method: "POST", body: fd });
      setCheckMode(null);
      setNeedsReason(false);
      setEarlyCheckoutInfo(null);

      // Greeting visibility — rewritten 2026-05-25 after Divya
      // again missed her "Good morning" on a late check-in (mobile
      // bug; web had a related setTimeout race). Now:
      //   • Happy path → standalone GreetingModal, auto-dismiss 2.5s
      //   • auto_half_day → AutoHalfDayModal with greeting EMBEDDED
      //     in the header. The greeting stays visible as long as the
      //     warning is on screen, so it can't be missed.
      //   • needs_review → PendingReviewModal, same treatment.
      // No more setTimeout queueing — the warning modal opens
      // immediately and carries the greeting with it.
      const employeeName = me?.user.name ?? null;
      if (res?.auto_half_day && res.admins && res.admins.length > 0) {
        setAutoHalfDayInfo({ admins: res.admins, kind, name: employeeName });
      } else if (res?.needs_review && res.admins && res.admins.length > 0) {
        setPendingReviewInfo({ admins: res.admins, kind, name: employeeName });
      } else {
        setGreeting({ kind, name: employeeName });
      }

      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      // Early-checkout gate: parse the structured body so we can pass
      // hours_worked + required_hours into the reason dialog as context.
      // ApiError stores the parsed body on .body; fall back to message
      // pattern-matching when older clients hit this branch.
      const apiErr = err as { body?: Record<string, unknown> } | undefined;
      const body = apiErr?.body && typeof apiErr.body === "object" ? apiErr.body : null;
      const errCode = body && typeof body.error === "string" ? (body.error as string) : "";

      if (kind === "out" && errCode === "early_checkout_reason_required" && !reason) {
        setEarlyCheckoutInfo({
          hours: typeof body?.hours_worked === "number" ? (body.hours_worked as number) : null,
          required: typeof body?.required_hours === "number" ? (body.required_hours as number) : 8,
        });
        setNeedsReason(true);
        setCheckErr(null);
      } else if (/reason|review|window/i.test(msg) && !reason) {
        setNeedsReason(true);
        setCheckErr(null);
      } else {
        setCheckErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Page header */}
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Attendance &amp; Leave
        </h1>
        <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
          Check in / out and manage your leaves.
        </p>
      </div>

      {/* Owner isn't on payroll — no personal check-in/out card. */}
      {!isOwner && (
        <ClockCard
          attendance={attendance}
          busy={busy}
          onCheckIn={() => setCheckMode("in")}
          onCheckOut={() => setCheckMode("out")}
        />
      )}

      {checkMode && (
        <CheckCaptureModal
          mode={checkMode}
          busy={busy}
          submitError={checkErr}
          needsReason={needsReason}
          earlyCheckoutHours={earlyCheckoutInfo?.hours ?? null}
          earlyCheckoutRequired={earlyCheckoutInfo?.required ?? null}
          onCancel={() => {
            setCheckMode(null);
            setCheckErr(null);
            setNeedsReason(false);
            setEarlyCheckoutInfo(null);
          }}
          onSubmit={(blob, coords, reason) => submitCheck(checkMode, blob, coords, reason)}
        />
      )}

      {pendingReviewInfo && (
        <PendingReviewModal
          admins={pendingReviewInfo.admins}
          greetingKind={pendingReviewInfo.kind}
          greetingName={pendingReviewInfo.name}
          onClose={() => setPendingReviewInfo(null)}
        />
      )}

      {autoHalfDayInfo && (
        <AutoHalfDayModal
          admins={autoHalfDayInfo.admins}
          greetingKind={autoHalfDayInfo.kind}
          greetingName={autoHalfDayInfo.name}
          onClose={() => setAutoHalfDayInfo(null)}
        />
      )}

      {greeting && (
        <GreetingModal
          kind={greeting.kind}
          name={greeting.name}
          onClose={() => setGreeting(null)}
        />
      )}

      {/* Attendance summary card — modern redesign per Divya's
          "make it beautiful" request. Each metric is a white tile with
          a colored icon circle, big number, and label. Subtle hover
          lift gives the page life without being garish. Aligned with
          the mobile app's icon-led row design for visual parity. */}
      {!isOwner && summary && (
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400">
                  <CalendarIcon />
                </div>
                <div>
                  <h2 className="text-[13px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    {isAdmin ? "My attendance" : "Your attendance"}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAdmin ? "Joined" : "You joined on"} {formatIndianDate(summary.date_of_joining)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3 p-4">
            {/* This month */}
            <div>
              <div className="mb-2 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  This month
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                <SummaryTile
                  icon="check"
                  label="Present"
                  value={
                    summary.this_month.working_days
                      ? `${summary.this_month.present} / ${summary.this_month.working_days}`
                      : summary.this_month.present
                  }
                  tone="emerald"
                  info={
                    isAdmin
                      ? `Working days this month minus filed leaves and admin-marked absences. Raw app check-ins: ${summary.this_month.present_checked_in ?? 0}.`
                      : "Working days this month — we count you present unless you filed a leave or admin marked you absent."
                  }
                />
                <SummaryTile
                  icon="half"
                  label={isAdmin ? "Half-day" : "Half day"}
                  value={summary.this_month.half_day}
                  tone="amber"
                  info={
                    isAdmin
                      ? "Days counted as half — either you left early or admin downgraded a late check-in to half-day."
                      : "Days that count as half — you left early or came too late."
                  }
                />
                <SummaryTile
                  icon="cross"
                  label="Absent"
                  value={summary.this_month.absent}
                  tone="rose"
                  info={
                    isAdmin
                      ? "Days admin marked you absent (no check-in, no approved leave)."
                      : "Days the manager marked you absent — no check-in and no leave."
                  }
                />
                <SummaryTile
                  icon="hourglass"
                  label={isAdmin ? "Pending" : "Waiting for manager"}
                  value={summary.this_month.pending_review}
                  tone="amber"
                  info={
                    isAdmin
                      ? "Late check-ins this month that are still waiting for admin to decide: full day, half day, or absent."
                      : "Late check-ins this month the manager has not decided on yet."
                  }
                />
                <SummaryTile
                  icon="palm"
                  label={isAdmin ? "Leave days" : "Days off"}
                  value={Number(summary.this_month.leave_days)}
                  tone="indigo"
                  info={
                    isAdmin
                      ? "Total leave days you applied for this month (approved + pending). Casual, sick, all types combined."
                      : "Leave days you asked for this month — both approved and waiting."
                  }
                  infoAlign="right"
                />
              </div>
            </div>

            {/* Lifetime */}
            <div>
              <div className="mb-2 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  {isAdmin ? "Lifetime" : "Since you joined"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <SummaryTile
                  icon="check"
                  label={isAdmin ? "Days worked" : "Days present"}
                  value={fmtDays(summary.total_days_worked)}
                  tone="emerald"
                  info={
                    isAdmin
                      ? "Every approved full day you've checked in since joining."
                      : "Every full day you came to work since you joined."
                  }
                />
                <SummaryTile
                  icon="palm"
                  label={isAdmin ? "Leaves taken" : "Days off taken"}
                  value={fmtDays(summary.total_leaves_taken)}
                  tone="indigo"
                  info={
                    isAdmin
                      ? "Total days off you've taken since joining — only counts approved leaves (not pending or rejected)."
                      : "All approved days off you have taken since you joined."
                  }
                />
                <SummaryTile
                  icon="half"
                  label={isAdmin ? "Half-days" : "Half days"}
                  value={summary.total_half_days}
                  tone="amber"
                  info={
                    isAdmin
                      ? "Every half-day on record since you joined."
                      : "Every half day since you joined."
                  }
                />
                <SummaryTile
                  icon="clock"
                  label={isAdmin ? "Late marks" : "Days late"}
                  value={summary.total_late_days}
                  tone={summary.total_late_days > 0 ? "rose" : "slate"}
                  info={
                    isAdmin
                      ? "Every check-in after the employee's shift cutoff. Cutoffs are set per shift in Company settings."
                      : "Every day you came after your shift cutoff time since you joined."
                  }
                  infoAlign="right"
                />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Recent attendance — replaces calendar visual with a clean list */}
      {attendance && attendance.recent.length > 0 && (
        <RecentAttendanceSection logs={attendance.recent} />
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">Leave</h2>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              onClick={() => setShowTypes((v) => !v)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {showTypes ? "Done" : "Manage leave types"}
            </button>
          )}
          {/* Owner doesn't apply for personal leave. */}
          {!isOwner && (
            <button
              onClick={() => setShowForm((v) => !v)}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
            >
              {showForm ? "Cancel" : "Apply for leave"}
            </button>
          )}
        </div>
      </div>

      {usage.length > 0 && <QuotaSummary usage={usage} />}

      {isAdmin && showTypes && (
        <LeaveTypesManager types={types} onChanged={() => void load()} />
      )}

      {showForm && (
        <NewLeaveForm
          types={types}
          usage={usage}
          holidays={holidays}
          activeCheckIn={attendance?.active ?? null}
          weeklyOffDays={me?.company?.weekly_off_days ?? [7]}
          onCreated={() => {
            setShowForm(false);
            void load();
          }}
        />
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 lg:col-span-2">
          <LeaveRequestsTable
            requests={requests}
            isAdmin={isAdmin || isHr}
            canManage={isAdmin}
            onChanged={() => void load()}
            types={types}
          />
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="mb-3 border-b border-slate-100 dark:border-slate-800/60 pb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Upcoming holidays
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Declared by your admin
            </p>
          </div>
          {holidays.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-6 text-center">
              <CalendarDays className="h-6 w-6 text-slate-300 dark:text-slate-600" strokeWidth={2} />
              <p className="text-[13px] text-slate-600 dark:text-slate-400">
                No holidays scheduled.
              </p>
              <p className="text-xs text-slate-500">
                {isAdmin ? "Add them from Admin → Holidays." : "Check back later."}
              </p>
            </div>
          ) : (
            <ul className="space-y-2 text-[13px]">
              {holidays.map((h) => (
                <li
                  key={h.id}
                  className="flex justify-between border-b border-slate-100 dark:border-slate-800/60 pb-2 last:border-0"
                >
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {h.name}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400 font-mono text-xs">
                    {formatIndianDate(h.date)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Second "Recent attendance" block was a duplicate of the one
          above (line ~352) — both rendered the same attendance.recent
          data. Removed per Divya's feedback. */}
    </div>
  );
}

function RecentAttendanceSection({ logs }: { logs: AttendanceLog[] }) {
  // Default to this month — matches the leaves view so the employee
  // sees a consistent date scope. They can switch via the pills.
  const [range, setRange] = useState<DateRange>(rangeForPreset("month"));

  const filtered = useMemo(() => {
    if (range.preset === "all") return logs;
    return logs.filter((l) => {
      const d = l.work_date || "";
      return d >= range.from && d <= range.to;
    });
  }, [logs, range]);

  const totalHours = filtered.reduce((sum, l) => sum + Number(l.hours || 0), 0);

  // "8h 38m" instead of "8.64 hrs" — matches the admin page format.
  // Same helper inlined here because /attendance isn't sharing a util
  // module with /admin/employees yet; if a third surface needs it we
  // can lift to @/lib/dates.ts. (2026-06-03 polish.)
  function fmtDuration(decimalHours: number | string | null | undefined): string {
    if (decimalHours == null || decimalHours === "") return "—";
    const dec = Number(decimalHours);
    if (!Number.isFinite(dec) || dec <= 0) return "—";
    const totalMin = Math.round(dec * 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Recent attendance</h2>

      <DateRangeFilter
        range={range}
        onChange={setRange}
        presets={["today", "yesterday", "month", "lastMonth", "fy", "all"]}
        summary={`${fmtDuration(totalHours)} · ${filtered.length} day(s)`}
        className="mb-4"
      />

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 py-8 text-center">
          <ClipboardList className="h-6 w-6 text-slate-300 dark:text-slate-600" strokeWidth={2} />
          <p className="text-[13px] font-medium text-slate-700 dark:text-slate-300">
            Nothing in this range.
          </p>
          <p className="text-xs text-slate-500">
            Pick a wider range or click &quot;All&quot;.
          </p>
        </div>
      ) : (
        <>
          {/* MOBILE — stacked rows. Avoids a 460 px horizontal-scroll
              table on phones; the four columns lay out as label/value
              pairs that fit comfortably below 375 px. */}
          <ul className="space-y-2 sm:hidden">
            {filtered.map((l) => (
              <li
                key={`m-att-${l.id}`}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                    {formatIndianDate(l.work_date)}
                  </div>
                  <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                    {isAdminAbsent(l) ? "—" : fmtDuration(l.hours)}
                  </div>
                </div>
                {isAdminAbsent(l) ? (
                  <div className="mt-1">
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                      <X className="h-3 w-3" strokeWidth={2} /> Marked absent by admin
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                    <span>
                      In <span className="font-mono">{new Date(l.check_in_at).toLocaleTimeString()}</span>
                    </span>
                    <span>
                      Out{" "}
                      <span className="font-mono">
                        {l.check_out_at ? new Date(l.check_out_at).toLocaleTimeString() : "—"}
                      </span>
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>

          {/* DESKTOP — table once we have horizontal room (≥640 px). */}
          <div className="hidden sm:block overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px] min-w-[460px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Check-in</th>
                  <th className="px-3 py-2">Check-out</th>
                  <th className="px-3 py-2 text-right">Hours</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => {
                  const absent = isAdminAbsent(l);
                  return (
                    <tr key={l.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2">{formatIndianDate(l.work_date)}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {absent ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                            <X className="h-3 w-3" strokeWidth={2} /> Marked absent
                          </span>
                        ) : (
                          new Date(l.check_in_at).toLocaleTimeString()
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-500">
                        {absent ? "—" : l.check_out_at ? new Date(l.check_out_at).toLocaleTimeString() : "—"}
                      </td>
                      <td className="px-3 py-2 text-right">{absent ? "—" : fmtDuration(l.hours)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Friendly time-of-day-aware greeting modal shown after a normal
 * on-time check-in or a regular check-out. Auto-dismisses after
 * ~2.5 seconds so it never blocks the employee from leaving the
 * page, but they can tap "Got it" to close earlier.
 *
 * Copy comes from lib/greeting.ts — same source the mobile app
 * uses, so the message is identical across surfaces.
 */
function GreetingModal({
  kind,
  name,
  onClose,
}: {
  kind: "in" | "out";
  name: string | null;
  onClose: () => void;
}) {
  const { emoji, headline, subtitle } =
    kind === "in" ? checkInGreeting(name) : checkOutGreeting(name);

  // Auto-dismiss after 2.5s. Cleared on unmount so we don't fire
  // setState on a gone component.
  useEffect(() => {
    const t = window.setTimeout(onClose, 2500);
    return () => window.clearTimeout(t);
  }, [onClose]);

  return (
    <div
      // items-center (not items-end sm:items-center) so the greeting
      // sits dead-center on phones too. Shashank 2026-05-27: the
      // bottom-pinned card on mobile felt easy to miss; he wants the
      // "Good morning" hello in the middle of the screen.
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-emerald-200 dark:border-emerald-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-800 rounded-t-xl px-5 py-5 text-center">
          <div className="text-4xl" aria-hidden>
            {emoji}
          </div>
          <h3 className="mt-2 text-base font-semibold text-emerald-900 dark:text-emerald-200">
            {headline}
          </h3>
          <p className="mt-1 text-[13px] text-emerald-800 dark:text-emerald-300">{subtitle}</p>
        </div>
        <div className="p-4">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-emerald-500"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * In-modal greeting banner used by the half-day + pending-review
 * modals. Identical emerald palette to the standalone GreetingModal
 * so the friendly hello reads the same regardless of whether the
 * day got flagged.
 *
 * Why this exists: the standalone GreetingModal auto-dismisses
 * after 2.5s, and the warning modal used to open 200ms later via
 * setTimeout — so the user saw the greeting for ~2s, often missed
 * it entirely. Embedding inside the warning means it stays on
 * screen as long as the warning does. See 2026-05-25 fix (Divya's
 * "no good morning popup" repro).
 */
function EmbeddedGreetingBanner({
  kind,
  name,
}: {
  kind: "in" | "out";
  name: string | null;
}) {
  const { emoji, headline, subtitle } =
    kind === "in" ? checkInGreeting(name) : checkOutGreeting(name);
  return (
    <div className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-3 flex items-start gap-3">
      <span className="text-2xl leading-none mt-0.5" aria-hidden>
        {emoji}
      </span>
      <div>
        <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
          {headline}
        </div>
        <div className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
          {subtitle}
        </div>
      </div>
    </div>
  );
}

/**
 * Shown when the backend auto-marks today's check-in as half day
 * (3+ hours past shift start). Different from the pending-review
 * modal in tone: this is DEFINITIVE (no admin decision needed),
 * just informational. Employee can still contact admin to discuss,
 * but the day is logged.
 */
function AutoHalfDayModal({
  admins,
  greetingKind,
  greetingName,
  onClose,
}: {
  admins: { name: string | null; phone: string | null }[];
  greetingKind: "in" | "out";
  greetingName: string | null;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-amber-300 dark:border-amber-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 rounded-t-xl px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-300">
              <Hourglass className="h-4 w-4" strokeWidth={2} />
            </span>
            <div>
              <h3 className="text-[13px] font-semibold text-amber-900 dark:text-amber-200">
                Today is half day
              </h3>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                You checked in more than 3 hours after your shift started, so today is logged as half day.
              </p>
            </div>
          </div>
        </div>

        <div className="p-5">
          {/* Greeting banner embedded inside the modal so the friendly
              hello stays visible even on a half-day check-in. See the
              2026-05-25 fix — was previously a standalone modal that
              flashed for 2s and got missed by Divya. */}
          <EmbeddedGreetingBanner kind={greetingKind} name={greetingName} />

          <p className="text-[13px] text-slate-700 dark:text-slate-300 mb-3">
            No admin approval needed — the day has been recorded. If you want to discuss it, reach out to your admin:
          </p>

          <ul className="space-y-2">
            {admins.map((a, i) => (
              <li
                key={i}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2.5"
              >
                <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                  {a.name || "(admin)"}
                </div>
                <div className="mt-0.5 flex flex-col gap-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {a.phone ? (
                    <a
                      href={`tel:${a.phone}`}
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline w-fit"
                    >
                      <Phone className="h-3.5 w-3.5" strokeWidth={2} /> {a.phone}
                    </a>
                  ) : (
                    <span className="text-slate-400 dark:text-slate-500">no phone on file</span>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={onClose}
            className="mt-5 w-full rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

function PendingReviewModal({
  admins,
  greetingKind,
  greetingName,
  onClose,
}: {
  // Backend now returns only {name, phone}. Email was dropped per Divya
  // — the modal is for "call your manager" moments where email isn't
  // useful.
  admins: { name: string | null; phone: string | null }[];
  greetingKind: "in" | "out";
  greetingName: string | null;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-amber-200 dark:border-amber-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 rounded-t-xl px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-300">
              <Clock className="h-4 w-4" strokeWidth={2} />
            </span>
            <div>
              <h3 className="text-[13px] font-semibold text-amber-900 dark:text-amber-200">
                Late check-in recorded
              </h3>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                Your attendance is logged and pending admin review.
              </p>
            </div>
          </div>
        </div>

        <div className="p-5">
          {/* Embedded greeting banner — same pattern as the half-day
              modal. Guarantees the friendly hello is visible even on
              a late check-in. See 2026-05-25 fix. */}
          <EmbeddedGreetingBanner kind={greetingKind} name={greetingName} />

          <p className="text-[13px] text-slate-700 dark:text-slate-300 mb-3">
            If you have any questions, please reach out to your admin:
          </p>

          <ul className="space-y-2">
            {admins.map((a, i) => (
              <li
                key={i}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2.5"
              >
                <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                  {a.name || "(admin)"}
                </div>
                <div className="mt-0.5 flex flex-col gap-0.5 text-xs text-slate-600 dark:text-slate-400">
                  {a.phone ? (
                    <a
                      href={`tel:${a.phone}`}
                      className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline w-fit"
                    >
                      <Phone className="h-3.5 w-3.5" strokeWidth={2} /> {a.phone}
                    </a>
                  ) : (
                    <span className="text-slate-400 dark:text-slate-500">no phone on file</span>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={onClose}
            className="mt-5 w-full rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

// Format a day count for the lifetime tiles. Backend serialises
// Decimal as a string like "204.16666666666666" or "6.8333333333";
// fmtDays rounds to 2 dp + strips trailing zeros so the tile reads
// "204.17" / "6.83" / "8" instead of the calculator dump.
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(parseFloat(num.toFixed(2)));
}

/** Modern stat tile — icon circle on top, big number, label below. */
function SummaryTile({
  icon,
  label,
  value,
  tone,
  info,
  infoAlign,
}: {
  icon: "check" | "half" | "cross" | "hourglass" | "palm" | "clock";
  label: string;
  value: number | string;
  tone: "indigo" | "emerald" | "amber" | "rose" | "slate";
  info?: string;
  /** Hover-tooltip alignment relative to the info icon. Pass "right"
   *  on the rightmost tile of a row so the bubble doesn't get clipped
   *  by the viewport. Pass "left" on the leftmost tile if the same
   *  issue ever surfaces there. */
  infoAlign?: "left" | "center" | "right";
}) {
  const iconBg = {
    emerald: "bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400",
    indigo: "bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400",
    amber: "bg-amber-100 dark:bg-amber-950 text-amber-600",
    rose: "bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400",
    slate: "bg-slate-100 dark:bg-slate-700 text-slate-500",
  }[tone];
  const valueColor = {
    emerald: "text-emerald-700 dark:text-emerald-300",
    indigo: "text-indigo-700 dark:text-indigo-300",
    amber: "text-amber-700 dark:text-amber-300",
    rose: "text-rose-700 dark:text-rose-300",
    slate: "text-slate-700 dark:text-slate-300",
  }[tone];

  return (
    // Compact horizontal layout — icon on left, number/label stacked
    // to the right, info bubble in corner. Saves ~40% of the vertical
    // space the old tall tile took. Himanshu 2026-06-09 — employee
    // attendance page was airy.
    <div className="group relative flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2.5 shadow-sm transition-colors hover:border-slate-300 dark:hover:border-slate-600">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${iconBg}`}>
        <SummaryIcon kind={icon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className={`text-xl font-bold tracking-tight tabular-nums leading-none ${valueColor}`}>
          {value}
        </div>
        <div className="mt-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-tight">{label}</div>
      </div>
      {info && (
        <div className="absolute top-1.5 right-1.5">
          <InfoIcon text={info} align={infoAlign} />
        </div>
      )}
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function SummaryIcon({ kind }: { kind: "check" | "half" | "cross" | "hourglass" | "palm" | "clock" }) {
  // Single colour via currentColor so we can recolour by parent class.
  const stroke = { stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;
  switch (kind) {
    case "check":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <polyline points="20 6 9 17 4 12" />
        </svg>
      );
    case "half":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "cross":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      );
    case "hourglass":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <path d="M6 2h12" />
          <path d="M6 22h12" />
          <path d="M6 2c0 5 6 6 6 10s-6 5-6 10" />
          <path d="M18 2c0 5-6 6-6 10s6 5 6 10" />
        </svg>
      );
    case "palm":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <path d="M22 12a10.06 10.06 0 0 0-20 0z" />
          <path d="M12 12v8a2 2 0 0 0 4 0" />
          <line x1="2" y1="12" x2="22" y2="12" />
        </svg>
      );
    case "clock":
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" {...stroke}>
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15 14" />
        </svg>
      );
  }
}

// Small info icon — pure CSS hover tooltip. The bubble's horizontal
// alignment is controllable so tooltips on the rightmost / leftmost
// tiles don't get clipped by the viewport edge.
//   align="center" (default): bubble centered on the icon
//   align="right":  bubble's right edge aligns with icon's right edge
//                   (use on right-edge tiles so the bubble extends left)
//   align="left":   mirror of right
function InfoIcon({
  text,
  align = "center",
}: {
  text: string;
  align?: "left" | "center" | "right";
}) {
  // Bubble position relative to the icon.
  const bubblePos =
    align === "right"
      ? "right-0"
      : align === "left"
        ? "left-0"
        : "left-1/2 -translate-x-1/2";
  // Arrow position — needs to land roughly under the icon, not under
  // the bubble's centre, when we shift the bubble sideways.
  const arrowPos =
    align === "right"
      ? "right-1.5"
      : align === "left"
        ? "left-1.5"
        : "left-1/2 -translate-x-1/2";

  return (
    <span className="group/info relative shrink-0">
      <span
        aria-label={text}
        role="img"
        className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-current text-[9px] font-semibold opacity-60 group-hover/info:opacity-100"
      >
        i
      </span>
      <span
        role="tooltip"
        className={`pointer-events-none absolute bottom-full mb-2 z-30 w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-[11px] font-normal normal-case tracking-normal leading-snug text-slate-700 dark:text-slate-300 shadow-lg opacity-0 transition-opacity group-hover/info:opacity-100 ${bubblePos}`}
      >
        {text}
        {/* Down-pointing arrow positioned under the icon (not centre of bubble) */}
        <span
          aria-hidden
          className={`absolute top-full -mt-px h-2 w-2 rotate-45 border-b border-r border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 ${arrowPos}`}
        />
      </span>
    </span>
  );
}

function ClockCard({
  attendance,
  busy,
  onCheckIn,
  onCheckOut,
}: {
  attendance: AttendanceStatus | null;
  busy: boolean;
  onCheckIn: () => void;
  onCheckOut: () => void;
}) {
  const active = attendance?.active;
  const checkedIn = !!active;
  const off = attendance?.off_today;
  const todayShift = attendance?.today_shift;
  const mustUseKiosk = !!attendance?.must_use_kiosk;
  const kioskMessage =
    attendance?.must_use_kiosk_message ||
    "Please mark your attendance on the shared restaurant phone — tap your name there.";

  // Detect "day already complete" — they checked in AND out today.
  // Pre-fix UX: card just read "You haven't checked in yet" with
  // [Check in] enabled, which was confusing — they HAD worked today,
  // just finished. New UX: show a green "Day complete" summary, plus
  // a less prominent "Check in again" link in case they're starting
  // a second session (split shift / came back).
  const todayIso = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const completedToday =
    !active
      ? (attendance?.recent ?? []).find(
          (l) => l.work_date === todayIso && !!l.check_out_at
        )
      : undefined;

  function fmtHHMM(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  }

  function fmtDuration(inIso: string, outIso: string): string {
    const sec = Math.max(0, Math.floor((new Date(outIso).getTime() - new Date(inIso).getTime()) / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  // On Sundays / company holidays, the backend rejects fresh check-in
  // and check-out attempts. Disable both buttons so the employee can't
  // try (and we surface a friendly banner instead). We still allow
  // check-out IF an active session exists from a prior working day —
  // that's a legitimate carryover case the backend permits.
  const offDayActive = !!off;
  const checkInDisabled = busy || checkedIn || offDayActive;
  const checkOutDisabled = busy || !checkedIn;

  // Kitchen team must use the shared restaurant phone — render a
  // pure-information card here, no camera button, no GPS request.
  // Previously the user had to grant camera + location and capture a
  // selfie BEFORE learning they couldn't check in this way.
  if (mustUseKiosk) {
    return (
      <section className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300">
            <Smartphone className="h-4 w-4" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[13px] font-semibold text-indigo-800 dark:text-indigo-200">
              Use the shared restaurant phone
            </h2>
            <p className="mt-1 text-[13px] text-indigo-900/90 dark:text-indigo-100/90">
              {kioskMessage}
            </p>
            {todayShift?.overridden_today && (
              <p className="mt-2 inline-flex items-center gap-1 text-xs text-indigo-700 dark:text-indigo-300">
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} /> Today only: moved to <b>{todayShift.shift}</b> shift (default {todayShift.default_shift})
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col items-start justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:flex-row sm:items-center">
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">Today</h2>
        {/* Per-day shift override notice. Renders only when admin
            flipped the employee's shift for today — staff sees a
            small indigo line above the regular status so they
            understand why their cutoff changed. */}
        {todayShift?.overridden_today && !offDayActive && (
          <p className="mt-1 text-xs text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1 rounded-md bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 px-2 py-1">
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
            Today only: moved to <b>{todayShift.shift}</b> shift (default {todayShift.default_shift})
          </p>
        )}
        {offDayActive ? (
          <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] text-amber-700 dark:text-amber-300">
            <Plane className="h-4 w-4" strokeWidth={2} />
            {off!.message} No check-in needed.
          </p>
        ) : checkedIn ? (
          <p className="mt-1 text-[13px] text-slate-400 dark:text-slate-500">
            Checked in at{" "}
            <span className="font-medium text-emerald-700 dark:text-emerald-300">
              {fmtHHMM(active!.check_in_at)}
            </span>
          </p>
        ) : completedToday ? (
          <div className="mt-1 space-y-0.5">
            <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="h-4 w-4" strokeWidth={2} />
              You&apos;ve completed your work today
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              In <span className="font-medium text-slate-800 dark:text-slate-200">{fmtHHMM(completedToday.check_in_at)}</span>
              {" · "}Out <span className="font-medium text-slate-800 dark:text-slate-200">{fmtHHMM(completedToday.check_out_at!)}</span>
              {" · "}
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {fmtDuration(completedToday.check_in_at, completedToday.check_out_at!)}
              </span>{" "}
              worked
            </p>
          </div>
        ) : (
          <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-400">You haven&apos;t checked in yet.</p>
        )}
      </div>

      <div className="flex gap-2 shrink-0">
        {/* One session per day — if today is already complete, hide
            both buttons entirely. Backend also rejects a second
            check-in with `already_completed_today`, so the rule is
            enforced at the API too. If an employee genuinely needs
            to come back for a second session, admin can adjust. */}
        {!completedToday && (
          <>
            <button
              onClick={onCheckIn}
              disabled={checkInDisabled}
              title={offDayActive ? off!.message : undefined}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-emerald-500 disabled:opacity-30"
            >
              <Check className="h-4 w-4" strokeWidth={2} />
              Check in
            </button>
            <button
              onClick={onCheckOut}
              disabled={checkOutDisabled}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-rose-500 disabled:opacity-30"
            >
              <X className="h-4 w-4" strokeWidth={2} />
              Check out
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function NewLeaveForm({
  types,
  usage,
  holidays,
  activeCheckIn,
  weeklyOffDays,
  onCreated,
}: {
  types: LeaveType[];
  usage: LeaveUsage[];
  holidays: Holiday[];
  activeCheckIn: AttendanceLog | null;
  weeklyOffDays: number[];
  onCreated: () => void;
}) {
  const [leaveTypeId, setLeaveTypeId] = useState<number | "">("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Block selecting a past date. Backend also enforces this so server-
  // bypassing tools can't sneak a backdated leave through, but the
  // `min` attr removes the calendar entries entirely so the user can't
  // even try.
  const todayIso = (() => {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${m}-${day}`;
  })();

  const selectedUsage =
    leaveTypeId === "" ? null : usage.find((u) => u.id === leaveTypeId) || null;

  // Compute working days between start and end, EXCLUDING company's
  // configured weekly off days (default Sun) + declared holidays. This
  // mirrors the backend's `Attendance.working_days_between/3` so the
  // preview matches what gets saved.
  //
  // JavaScript Date.getDay() returns 0..6 (Sun=0); the backend speaks
  // ISO weekday 1..7 (Sun=7). The conversion `dow === 0 ? 7 : dow`
  // bridges the two.
  const holidaySet = new Set(holidays.map((h) => h.date));
  const weeklyOffSet = new Set(weeklyOffDays);
  const requestedDays = (() => {
    if (!startDate || !endDate) return 0;
    const s = new Date(startDate);
    const e = new Date(endDate);
    if (e.getTime() < s.getTime()) return 0;
    let count = 0;
    for (
      const d = new Date(s.getTime());
      d.getTime() <= e.getTime();
      d.setDate(d.getDate() + 1)
    ) {
      const jsDow = d.getDay(); // 0..6, Sun=0
      const isoDow = jsDow === 0 ? 7 : jsDow; // 1..7, Sun=7
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
      if (!weeklyOffSet.has(isoDow) && !holidaySet.has(iso)) count++;
    }
    return count;
  })();
  const monthlyQuota = selectedUsage?.monthly_quota
    ? Number(selectedUsage.monthly_quota)
    : null;
  const usedThisMonth = selectedUsage ? Number(selectedUsage.used_this_month) : 0;
  const wouldExceed =
    monthlyQuota !== null && requestedDays > 0 && usedThisMonth + requestedDays > monthlyQuota;

  // Employee-facing leave picker shows Sick Leave + Other always,
  // and Emergency Leave (EML) only when:
  //   * the user has an open check-in for today (activeCheckIn is set
  //     and its work_date is today)
  // Backend enforces the same rule on submit — this is the UX layer.
  const checkedInToday = (() => {
    if (!activeCheckIn) return false;
    const wd = activeCheckIn.work_date;
    return wd === todayIso;
  })();

  const employeePickerTypes = types.filter((t) => {
    if (t.code === "SL" || t.code === "OTH") return true;
    if (t.code === "EML") return checkedInToday;
    return false;
  });

  const selectedType = types.find((t) => t.id === leaveTypeId);
  const isOther = selectedType?.code === "OTH";
  const isEmergency = selectedType?.code === "EML";

  // EML locks the date range to today (single day). Force the dates
  // whenever EML becomes the selected type so the user can't end up
  // with a stale future date in start/end after switching.
  useEffect(() => {
    if (isEmergency) {
      if (startDate !== todayIso) setStartDate(todayIso);
      if (endDate !== todayIso) setEndDate(todayIso);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmergency]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);

    // Surface a clean error before hitting the server. Without this
    // an empty leave_type_id hit Repo.get(LeaveType, "") on the
    // backend and bubbled up as a 400 "Bad Request" with no detail.
    if (leaveTypeId === "" || leaveTypeId === null) {
      setErr("Please pick a leave type.");
      return;
    }
    if (!startDate || !endDate) {
      setErr("Please pick both From and To dates.");
      return;
    }
    // "Other" leave type requires a reason — that's the whole point
    // of having it (Sick is self-explanatory; Other could be anything
    // and admin needs context to approve).
    if (isOther && reason.trim().length < 3) {
      setErr("Please write a short reason for 'Other' leave.");
      return;
    }
    // Emergency Leave also needs a reason — admin sees the 🚨 ping
    // and needs to know why immediately ("Father in hospital", etc).
    if (isEmergency && reason.trim().length < 3) {
      setErr("Please write a short reason for the emergency.");
      return;
    }

    setBusy(true);
    try {
      await api("/leave/requests", {
        method: "POST",
        body: { leave_type_id: leaveTypeId, start_date: startDate, end_date: endDate, reason },
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 md:grid-cols-4"
    >
      <Select
        label="Type"
        value={leaveTypeId}
        onChange={(v) => setLeaveTypeId(Number(v))}
        required
      >
        <option value="">Select…</option>
        {employeePickerTypes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
      <Input
        label="From"
        type="date"
        value={startDate}
        onChange={setStartDate}
        min={todayIso}
      />
      <Input
        label="To"
        type="date"
        value={endDate}
        onChange={setEndDate}
        min={startDate || todayIso}
      />
      <Input
        // Reason is REQUIRED for Other + Emergency Leave (admin needs
        // context to act on those). Sick Leave keeps it optional —
        // "sick" is self-explanatory. The label asterisk + placeholder
        // change with the picked type so the user doesn't have to hit
        // submit before learning a reason is needed.
        label={isOther || isEmergency ? "Reason *" : "Reason"}
        value={reason}
        onChange={setReason}
        placeholder={
          isEmergency
            ? "Required — e.g. Family emergency, urgent doctor visit"
            : isOther
              ? "Required — e.g. Wedding, family function, personal work"
              : "Optional"
        }
        required={isOther || isEmergency}
      />

      {requestedDays > 0 && startDate && endDate && (
        <div className="md:col-span-4">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
            <strong>{requestedDays}</strong> working day(s) — Sundays and company
            holidays in this range are excluded from the count.
          </div>
        </div>
      )}

      {selectedUsage && monthlyQuota !== null && (
        <div className="md:col-span-4">
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${
              wouldExceed
                ? "border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
                : "border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
            }`}
          >
            {wouldExceed ? (
              <>
                <TriangleAlert className="mr-1 inline h-3.5 w-3.5 align-text-bottom" strokeWidth={2} /> This request would put you at{" "}
                <strong>{usedThisMonth + requestedDays}</strong> of{" "}
                <strong>{monthlyQuota}</strong> {selectedUsage.name} day(s) this month —
                you&apos;ll be over the limit. The server will reject it.
              </>
            ) : (
              <>
                Eligibility: you&apos;ve used <strong>{usedThisMonth}</strong> of{" "}
                <strong>{monthlyQuota}</strong> {selectedUsage.name} day(s) this month.
                {requestedDays > 0 && (
                  <>
                    {" "}
                    Requesting {requestedDays} more is fine.
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div className="md:col-span-4">
        {err && <div className="mb-2 text-xs text-rose-700 dark:text-rose-300">{err}</div>}
        <button
          disabled={busy || wouldExceed || leaveTypeId === "" || !startDate || !endDate}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {busy
            ? "Submitting…"
            : wouldExceed
              ? "Over monthly quota"
              : leaveTypeId === ""
                ? "Pick a leave type"
                : !startDate || !endDate
                  ? "Pick dates"
                  : "Submit request"}
        </button>
      </div>
    </form>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  min,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  min?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs text-slate-500">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        min={min}
        placeholder={placeholder}
        required={required}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
  required,
}: {
  label: string;
  value: number | string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs text-slate-500">
        {label}
        {required && <span className="text-rose-600 dark:text-rose-400"> *</span>}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
      >
        {children}
      </select>
    </label>
  );
}

function StatusPill({ status }: { status: string }) {
  const cls =
    status === "approved"
      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
      : status === "rejected"
        ? "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
        : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300";
  return (
    <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${cls}`}>
      {status}
    </span>
  );
}

// ----------------- Quota summary -----------------

function QuotaSummary({ usage }: { usage: LeaveUsage[] }) {
  const withQuota = usage.filter((u) => u.monthly_quota);
  if (withQuota.length === 0) return null;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
        This month
      </h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {withQuota.map((u) => {
          const used = Number(u.used_this_month);
          const quota = Number(u.monthly_quota);
          const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;
          const overLimit = used > quota;
          return (
            <div
              key={u.id}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-3"
            >
              <div className="flex items-baseline justify-between">
                <span className="text-[13px] font-medium text-slate-800 dark:text-slate-200">{u.name}</span>
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  {used} / {quota} day(s)
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    overLimit
                      ? "bg-rose-500"
                      : pct > 75
                        ? "bg-amber-400"
                        : "bg-indigo-500"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ----------------- Admin: Leave types manager -----------------

function LeaveTypesManager({
  types,
  onChanged,
}: {
  types: LeaveType[];
  onChanged: () => void;
}) {
  const { confirm } = useDialog();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [annual, setAnnual] = useState("");
  const [monthly, setMonthly] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/leave/types", {
        method: "POST",
        body: {
          name,
          code: code || name.toUpperCase().replace(/\s+/g, "_"),
          annual_quota: annual ? Number(annual) : null,
          monthly_quota: monthly ? Number(monthly) : null,
        },
      });
      setName("");
      setCode("");
      setAnnual("");
      setMonthly("");
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function updateOne(id: number, patch: Partial<LeaveType>) {
    setBusy(true);
    setErr(null);
    try {
      await api(`/leave/types/${id}`, { method: "PATCH", body: patch });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (
      !(await confirm({
        title: "Delete this leave type?",
        body: "Existing requests will keep referring to it.",
        tone: "danger",
      }))
    )
      return;
    setBusy(true);
    try {
      await api(`/leave/types/${id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Leave types</h3>

      <div className="overflow-x-auto -mx-4 px-4">
        <table className="w-full text-[13px] min-w-[640px]">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Code</th>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2 text-right">Annual quota</th>
              <th className="px-3 py-2 text-right">Monthly quota</th>
              <th className="px-3 py-2 text-right"></th>
            </tr>
          </thead>
          <tbody>
            {types.length === 0 && (
              <tr>
                <td colSpan={5} className="py-4 text-center text-xs text-slate-500">
                  No leave types yet — add one below.
                </td>
              </tr>
            )}
            {types.map((t) => (
              <tr key={t.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-3 py-2 font-mono text-xs">{t.code}</td>
                <td className="px-3 py-2">{t.name}</td>
                <td className="px-3 py-2 text-right">
                  <input
                    type="number"
                    defaultValue={t.annual_quota || ""}
                    onBlur={(e) =>
                      e.target.value !== (t.annual_quota || "") &&
                      updateOne(t.id, {
                        annual_quota: e.target.value ? (Number(e.target.value) as unknown as string) : null,
                      })
                    }
                    className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-right text-xs"
                    placeholder="—"
                  />
                </td>
                <td className="px-3 py-2 text-right">
                  <input
                    type="number"
                    defaultValue={t.monthly_quota || ""}
                    onBlur={(e) =>
                      e.target.value !== (t.monthly_quota || "") &&
                      updateOne(t.id, {
                        monthly_quota: e.target.value ? (Number(e.target.value) as unknown as string) : null,
                      })
                    }
                    className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-right text-xs"
                    placeholder="—"
                  />
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    onClick={() => remove(t.id)}
                    className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:text-rose-700"
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form
        onSubmit={add}
        className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 dark:border-slate-800 pt-4 sm:grid-cols-5"
      >
        <Input label="Name" value={name} onChange={setName} />
        <Input label="Code (auto if blank)" value={code} onChange={setCode} />
        <Input label="Annual quota" value={annual} onChange={setAnnual} type="number" />
        <Input label="Monthly quota" value={monthly} onChange={setMonthly} type="number" />
        <div className="flex items-end">
          <button
            type="submit"
            disabled={busy || !name}
            className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Adding…" : "Add type"}
          </button>
        </div>
      </form>

      {err && <p className="mt-2 text-xs text-rose-700 dark:text-rose-300">{err}</p>}
      <p className="mt-3 text-[11px] text-slate-500">
        Tip: leave a quota field blank for unlimited. Monthly quota is enforced when an
        employee submits a leave request.
      </p>
    </section>
  );
}
