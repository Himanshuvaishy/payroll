"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  PartyPopper,
  CalendarDays,
  Palmtree,
  ChevronDown,
} from "lucide-react";
import { api, type Holiday } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDialog } from "@/components/ui/dialog";
import { formatIndianDate } from "@/lib/dates";

/**
 * Build a "27m late" / "1h 12m late" string for a UTC check-in time
 * vs the user's late_after HH:MM cutoff (interpreted as IST). Returns
 * an empty string if the check-in was at-or-before the cutoff, or if
 * either input is missing — keeps the rendering site simple.
 */
// Backend Decimal → display string. Rounds to 2dp + drops trailing
// zeros so the tile shows "204.17" / "6.83" / "8" instead of
// "204.16666666666666". Same helper exists in attendance/page.tsx
// and admin/employees/[id]/page.tsx — duplicated rather than
// extracted because all three pages would otherwise need to import
// from a util module that doesn't yet exist.
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(parseFloat(num.toFixed(2)));
}

function lateByLabel(
  checkInIso: string | null | undefined,
  lateAfter: string | null | undefined,
): string {
  if (!checkInIso || !lateAfter) return "";
  const m = /^(\d{1,2}):(\d{2})/.exec(lateAfter);
  if (!m) return "";
  const cutoffMin = Number(m[1]) * 60 + Number(m[2]);
  const utc = new Date(checkInIso);
  if (Number.isNaN(utc.getTime())) return "";
  // Add 5h30m so the resulting Date's UTC components express IST.
  const ist = new Date(utc.getTime() + (5 * 60 + 30) * 60_000);
  const checkInMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const delay = checkInMin - cutoffMin;
  if (delay <= 0) return "";
  if (delay < 60) return `${delay}m late`;
  const h = Math.floor(delay / 60);
  const mins = delay % 60;
  return mins === 0 ? `${h}h late` : `${h}h ${mins}m late`;
}

type LeaveUsageRow = {
  id: number;
  name: string;
  code: string;
  monthly_quota: string | null;
  annual_quota?: string | null;
  used_this_month: string;
  used_this_year?: string;
};

type PendingApproval = {
  // Discriminator — backend tags each row so the frontend can render
  // and route the right way. Older payloads (pre-2026-05-18) didn't
  // include this, so default to "leave" when missing.
  kind?: "leave" | "late_check_in";
  id: number;
  employee: { id: number; employee_code: string; name: string | null };
  // Leave fields
  leave_type?: { id: number; name: string } | null;
  start_date?: string;
  end_date?: string;
  days?: string;
  reason?: string | null;
  // Late check-in fields
  work_date?: string;
  check_in_at?: string;
  late_reason?: string | null;
  // Common
  submitted_at: string;
  hours_pending: number;
};

type ApprovalsSummary = {
  total: number;
  leaves: number;
  emergency_leaves?: number;
  late_reviews: number;
  reimbursements: number;
};

// "HH:MM" (24h) → "h:MM AM/PM" for the event-shift banner.
// e.g. "10:00" → "10:00 AM"   "19:00" → "7:00 PM"
function formatTime12h(hhmm: string): string {
  if (!hhmm || !hhmm.includes(":")) return hhmm || "";
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const m = mStr;
  if (Number.isNaN(h)) return hhmm;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${period}`;
}

// One-day "event shift" surfaced on the employee dashboard. Backend
// populates from Payroll.Shifts.list_event_shifts/3 filtered to the
// rows where this employee is assigned via shift_overrides.
type EventShift = {
  id: number;
  name: string;
  emoji: string;
  event_date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string;
  late_after_time: string;
};

type DashboardData = {
  owner?: boolean;
  employee_count?: number;
  admin_count?: number;
  approvals_summary?: ApprovalsSummary;
  since_joining?: {
    joining_date: string | null;
    working_days: number;
    // days_worked is the *trusted* count: working_days minus leaves
    // minus admin-marked absences. If neither was recorded for a
    // day, we assume the employee was at work (the app rollout is
    // recent — check-ins lag reality).
    days_worked: number;
    // Raw count of attendance_log rows — kept for transparency,
    // shown in the tile subtitle so admins can spot under-using
    // teams without making the headline number look bad.
    days_checked_in?: number;
    leaves_taken?: number;
    days_absent?: number;
  };
  today: {
    date: string;
    active_check_in: { id: number; check_in_at: string } | null;
    is_late_today: boolean;
    shift?: string;
    late_after?: string;
  };
  attendance: {
    days_logged_this_month: number;
    days_logged_this_week: number;
    late_marks_this_month: number;
    late_marks_this_week: number;
    late_dates: string[];
    late_history?: {
      id: number;
      work_date: string;
      check_in_at: string;
      late_reason: string | null;
      review_status: string;
    }[];
    absent_history?: {
      id: number;
      start_date: string;
      end_date: string;
      days: string;
      reason: string | null;
      status: string;
      leave_type: string | null;
    }[];
    total_absent_days?: string;
    recent: {
      id: number;
      work_date: string;
      check_in_at: string;
      check_out_at: string | null;
      hours: number | null;
    }[];
  };
  leave: {
    usage_this_month: LeaveUsageRow[];
    my_pending_requests: number;
    upcoming?: {
      id: number;
      start_date: string;
      end_date: string;
      days: string;
      reason: string | null;
      status: "approved" | "pending";
      leave_type: string | null;
      // Backend-computed: true iff employee can self-withdraw this
      // leave right now (status, date, and same-day shift-start
      // checks all pass). Drives the Withdraw button visibility.
      can_withdraw?: boolean;
    }[];
  };
  holiday?: {
    // Non-null only when today is a holiday at this company. Drives
    // the "🎉 Today is a holiday" banner so the employee knows
    // they don't need to check in.
    today: { id: number; name: string; date: string } | null;
    // Next ~30 days of upcoming holidays — small list shown under
    // the leave section so staff can plan around them.
    upcoming: { id: number; name: string; date: string }[];
  };
  event?: {
    // The one-day "event shift" the employee is on TODAY (if any).
    // Drives a big amber banner showing custom shift timings:
    // "📣 Today is Eid mubarak — your shift is 10:00 AM to 7:00 PM,
    // late after 10:15 AM." Null on normal days.
    today: EventShift | null;
    // Event shifts the employee is assigned to in the next 7 days
    // (excluding today). Drives a smaller "📅 Upcoming events" card.
    upcoming: EventShift[];
  };
  pay: {
    latest_payslip: {
      id: number;
      gross: string;
      net: string;
      deductions: string;
      period_start: string | null;
      period_end: string | null;
    } | null;
    current_salary: {
      monthly_gross: string;
      monthly_deductions: string;
      monthly_net: string;
      ctc_annual: string;
      effective_from: string;
    } | null;
    has_salary_structure: boolean;
  };
  settings: { work_start_time: string; late_after_time: string; shift?: string };
  pending_approvals?: PendingApproval[];
};

export default function DashboardPage() {
  const { me } = useAuth();
  const { confirm, alert } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [data, setData] = useState<DashboardData | null>(null);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  // busyId state removed with the inline approvals strip (2026-05-18).
  // Which detail panel (if any) is currently expanded on the employee dash.
  const [detail, setDetail] = useState<"late" | "absent" | null>(null);
  // Disables the Withdraw button on the upcoming-leave card while the
  // cancel POST is in-flight, to prevent double-clicks.
  const [withdrawingLeaveId, setWithdrawingLeaveId] = useState<number | null>(null);

  async function load() {
    try {
      const r = await api<{ data: DashboardData }>("/dashboard");
      setData(r.data);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void load();
    void api<{ data: Holiday[] }>("/leave/holidays")
      .then((r) => setHolidays(r.data))
      .catch(() => {});
  }, []);

  // Live refresh — pull the dashboard every 30s so check-ins, late
  // marks, leaves, and pending approvals appear without manual reload.
  // Pauses while the tab is hidden so we don't burn quota.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void load();
    };
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // approveOrReject + busyId state removed 2026-05-18 along with the
  // inline PendingApprovalsCard. Actions happen on /admin/approvals now.

  // Cancels an upcoming leave from the dashboard card. Same backend
  // rule as the attendance-page Withdraw action — pending OR
  // approved-not-yet-started leaves can be soft-cancelled.
  async function withdrawUpcomingLeave(leaveId: number, daysLabel: string, typeLabel: string) {
    if (
      !(await confirm({
        title: `Withdraw this ${daysLabel}-day ${typeLabel} leave request?`,
        confirmLabel: "Withdraw",
        tone: "danger",
      }))
    )
      return;
    setWithdrawingLeaveId(leaveId);
    try {
      await api(`/leave/requests/${leaveId}/cancel`, { method: "POST", body: {} });
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Withdraw failed");
    } finally {
      setWithdrawingLeaveId(null);
    }
  }

  if (!data) {
    return <DashboardSkeleton />;
  }

  const latest = data.pay.latest_payslip;
  const isOwner = data.owner === true;

  return (
    <div className="space-y-5">
      {/* Page header — flat, no accent bar, matching the ATS shell. */}
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {isOwner ? "Owner dashboard" : "Home"}
        </h1>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          {isOwner
            ? `Welcome back, ${me?.user.name.split(" ")[0]}. You run payroll for your team.`
            : `Hi ${me?.user.name.split(" ")[0]} — here is your work info.`}
        </p>
      </div>

      {/* Pending approvals strip removed 2026-05-18 — the dedicated
          /admin/approvals page (reached via the Approvals queue tile
          below) now hosts the full list with all three kinds in
          consistent sections. Keeping the strip here was duplicating
          the same actions in two places and made the dashboard noisy
          when many items were pending. */}

      {/* Emergency leave callout — admin-only, only when count > 0.
          Loud red banner above everything else so the owner sees it
          the second they open the dashboard. Routes to the approvals
          page where they can approve/reject. */}
      {isAdmin && (data.approvals_summary?.emergency_leaves ?? 0) > 0 && (
        <Link
          href="/admin/approvals"
          className="block rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 transition hover:bg-rose-100 dark:hover:bg-rose-950/60"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" strokeWidth={2} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-rose-900 dark:text-rose-200">
                {data.approvals_summary?.emergency_leaves === 1
                  ? "1 emergency leave needs your attention"
                  : `${data.approvals_summary?.emergency_leaves} emergency leaves need your attention`}
              </p>
              <p className="mt-0.5 text-xs text-rose-700 dark:text-rose-300">
                Filed by employee after check-in. Tap to review.
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" strokeWidth={2} />
          </div>
        </Link>
      )}

      {/* Holiday banner — shown to BOTH admins and employees when
          today is a company holiday. Reads from the server-driven
          dashboard payload (Dashboard.for_employee/2) so it stays
          in sync with whatever the admin declared on /admin/holidays. */}
      {data.holiday?.today && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4">
          <div className="flex items-start gap-2.5">
            <PartyPopper className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={2} />
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-amber-900 dark:text-amber-200">
                Today is a holiday — {data.holiday.today.name}
              </p>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                Declared by your admin. No check-in needed today.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Event shift TODAY — prominent amber banner with the custom
          timings, so the staff member knows their shift is different
          today. Reads from Dashboard.event_shifts_for_employee/3
          (server-driven, stays in sync if admin edits the event). */}
      {data.event?.today && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4">
          <div className="flex items-start gap-2.5">
            <span className="text-base leading-none" aria-hidden>
              {data.event.today.emoji || "📣"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-amber-900 dark:text-amber-100">
                Today is <span className="font-bold">{data.event.today.name}</span>
              </p>
              <p className="mt-1 text-xs text-amber-900 dark:text-amber-200">
                Your shift today is{" "}
                <span className="font-semibold">
                  {formatTime12h(data.event.today.start_time)}
                </span>{" "}
                –{" "}
                <span className="font-semibold">
                  {formatTime12h(data.event.today.end_time)}
                </span>
                . Late after{" "}
                <span className="font-semibold">
                  {formatTime12h(data.event.today.late_after_time)}
                </span>
                .
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Upcoming event shifts — pill list, just like upcoming holidays.
          Only shows if there's at least one in the next 7 days, so
          staff know about an event before the day arrives. */}
      {data.event?.upcoming && data.event.upcoming.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <CalendarDays className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
            Upcoming events
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {data.event.upcoming.map((ev) => (
              <li
                key={ev.id}
                className="rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-200"
                title={`Late after ${ev.late_after_time}`}
              >
                <span className="mr-1">{ev.emoji || "🎉"}</span>
                <span className="font-medium">{ev.name}</span>
                <span className="ml-1.5 text-amber-700 dark:text-amber-300">
                  · {formatIndianDate(ev.event_date)} · {ev.start_time}–{ev.end_time}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Upcoming holidays — small inline pill list. Only shown if
          there are any in the next 30 days, doesn't clutter
          dashboards for companies with no upcoming days off. */}
      {data.holiday?.upcoming && data.holiday.upcoming.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Upcoming holidays</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {data.holiday.upcoming.slice(0, 5).map((h) => (
              <li
                key={h.id}
                className="rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-200"
              >
                <span className="font-medium">{h.name}</span>
                <span className="ml-1.5 text-amber-700 dark:text-amber-300">· {formatIndianDate(h.date)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* TOP STATS */}
      {isOwner ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {/* Approvals queue: send admin to whichever page has the bulk
              of pending items. Late check-in reviews live on the Daily
              Attendance page (/admin/attendance). Pending leaves +
              reimbursements live on /attendance. If the only pending
              item is a late review, /attendance is the wrong landing
              page — caller-screenshot bug Divya hit. */}
          <Link href="/admin/approvals" className="block">
            <StatTile
              label="Approvals queue"
              // Use the strip length so the tile and inline list always
              // agree. Always routes to the dedicated /admin/approvals
              // page so the admin lands somewhere that shows ALL three
              // kinds (leaves + late check-ins + reimbursements) instead
              // of guessing based on which counter is non-zero.
              value={data.pending_approvals?.length ?? 0}
              sub={approvalsSubtitle(data.approvals_summary)}
              tone={(data.pending_approvals?.length ?? 0) > 0 ? "rose" : undefined}
              arrow
            />
          </Link>
          <Link href="/admin/employees" className="block">
            <StatTile
              label="Employees"
              value={data.employee_count ?? "—"}
              // Hide the multi-admin count from the dashboard tile.
              // The viewer is always one admin themselves; co-owners
              // are visible in /admin/employees if they need to be
              // managed, but the dashboard tile shouldn't broadcast
              // "2 admins" as a headline number. Always reads as
              // "1 admin · manage team" for any admin viewing it.
              sub="1 admin · manage team"
              arrow
            />
          </Link>
          <Link href="/admin/pay-runs" className="block">
            <StatTile
              label="Pay runs"
              value="—"
              sub="generate payslips"
              arrow
            />
          </Link>
          {/* Upcoming leave — replaces the Tax projection tile on the
              owner dashboard. Owners aren't on payroll so a tax tile
              isn't useful to them; who's on leave is what an owner
              actually wants at a glance. Routes to /attendance where
              the Ongoing/Upcoming leave filter lives. */}
          <Link href="/attendance?leave=upcoming" className="block">
            <StatTile
              label="Upcoming leave"
              value="—"
              sub="who's off & when"
              arrow
            />
          </Link>
        </div>
      ) : (
      <>
      {/* Plain employees see 3 tiles (no Net Pay) so use cols-3 on desktop
          to avoid an empty 4th slot. Admins still see 4. */}
      <div className={`grid grid-cols-2 gap-3 ${isAdmin ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        {data.since_joining && data.since_joining.joining_date ? (() => {
          const sj = data.since_joining;
          const leaves = Number(sj.leaves_taken ?? 0);
          const absent = Number(sj.days_absent ?? 0);
          const checkedIn = Number(sj.days_checked_in ?? 0);
          // Build a compact subtitle that explains the math. We
          // always say *when*, then qualify with what's been recorded
          // so a low check-in count isn't read as "absent".
          const parts: string[] = [`since ${sj.joining_date}`];
          if (leaves > 0) parts.push(`${leaves} leave${leaves === 1 ? "" : "s"}`);
          if (absent > 0) parts.push(`${absent} absent`);
          if (leaves === 0 && absent === 0 && checkedIn < sj.working_days) {
            // No leaves filed, no absent marks — we're trusting that
            // gap days were worked. Call it out so the employee knows
            // the system isn't penalising them.
            parts.push("no leaves filed");
          }
          return (
            <StatTile
              label={isAdmin ? "Days worked" : "Days you worked"}
              value={`${fmtDays(sj.days_worked)} / ${fmtDays(sj.working_days)}`}
              sub={parts.join(" · ")}
              tone="emerald"
            />
          );
        })() : (
          <StatTile
            label={isAdmin ? "Days logged" : "Days you came"}
            value={`${data.attendance.days_logged_this_week} / ${data.attendance.days_logged_this_month}`}
            sub="this week / month"
          />
        )}
        <StatTile
          label={isAdmin ? "Late" : "Days late"}
          value={data.attendance.late_history?.length ?? data.attendance.late_marks_this_month}
          sub={
            (data.attendance.late_history?.length ?? data.attendance.late_marks_this_month) > 0
              ? (isAdmin ? "click for reasons" : "tap to see why")
              : (isAdmin ? "no late marks" : "no late days")
          }
          tone={
            (data.attendance.late_history?.length ?? data.attendance.late_marks_this_month) > 0
              ? "amber"
              : undefined
          }
          arrow={(data.attendance.late_history?.length ?? data.attendance.late_marks_this_month) > 0}
          active={detail === "late"}
          onClick={
            (data.attendance.late_history?.length ?? data.attendance.late_marks_this_month) > 0
              ? () => setDetail((d) => (d === "late" ? null : "late"))
              : undefined
          }
        />
        {(() => {
          const totalDays = data.attendance.total_absent_days
            ? Number(data.attendance.total_absent_days)
            : 0;
          const records = data.attendance.absent_history?.length ?? 0;
          const hasAny = records > 0;
          return (
            <StatTile
              // Per Divya — keep the original "Absent / Leaves" label.
              // It conveys both unauthorised absences AND approved leave
              // in one tile; "Days off" sounded like only leaves and
              // confused the kitchen team. Tap opens the same detail
              // panel listing every absent/leave record with reason.
              label="Absent / Leaves"
              value={totalDays}
              sub={
                hasAny
                  ? `${records} record${records === 1 ? "" : "s"} · ${isAdmin ? "click" : "tap"} for reasons`
                  : "none yet"
              }
              tone={hasAny ? "rose" : undefined}
              arrow={hasAny}
              active={detail === "absent"}
              onClick={
                hasAny
                  ? () => setDetail((d) => (d === "absent" ? null : "absent"))
                  : undefined
              }
            />
          );
        })()}
        {/* Net Pay tile hidden for plain employees per Divya — kitchen
            staff don't need to see salary on their landing screen.
            Admins/owners still see it. */}
        {isAdmin && data.pay.current_salary ? (
          <NetPayTile
            value={`₹${Number(data.pay.current_salary.monthly_net).toLocaleString("en-IN")}`}
          />
        ) : isAdmin && latest ? (
          <NetPayTile
            value={`₹${Number(latest.net).toLocaleString("en-IN")}`}
          />
        ) : !isAdmin ? null : (
          <StatTile
            label="Shift"
            value={shiftLabel(data.today.shift ?? "morning")}
            sub="your assigned team"
          />
        )}
      </div>

      {/* Expandable detail panel: only for employees, shows when a clickable
          tile is active. Late or Absent rows with their reasons. */}
      {detail === "late" && data.attendance.late_history && (
        <DetailPanel
          title={isAdmin ? "Late check-ins" : "Days you came late"}
          subtitle={
            isAdmin
              ? `${data.attendance.late_history.length} record(s) since you joined`
              : `${data.attendance.late_history.length} time${data.attendance.late_history.length === 1 ? "" : "s"} since you joined`
          }
          onClose={() => setDetail(null)}
        >
          {data.attendance.late_history.length === 0 ? (
            <li className="text-sm text-slate-500">
              {isAdmin ? "No late marks yet." : "You have not come late yet."}
            </li>
          ) : (
            data.attendance.late_history.map((l) => {
              // Compute "how late" using the user's late_after cutoff
              // (data.today.late_after). On the employee's own
              // dashboard this is always their shift's cutoff, so the
              // math is correct without per-row shift info.
              const lateByText = lateByLabel(l.check_in_at, data.today.late_after);
              return (
              <li
                key={l.id}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2 last:border-0"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {formatIndianDate(l.work_date)}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {isAdmin ? "Checked in at" : "You came at"}{" "}
                    {new Date(l.check_in_at).toLocaleTimeString("en-IN", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    {lateByText && (
                      <span className="ml-2 rounded-md bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        {lateByText}
                      </span>
                    )}
                    {l.review_status === "pending" && (
                      <span className="ml-2 rounded-md bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                        {isAdmin ? "pending review" : "waiting for manager"}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    <span className="text-slate-500">{isAdmin ? "Reason: " : "Why: "}</span>
                    {l.late_reason || <span className="italic text-slate-400 dark:text-slate-500">—</span>}
                  </div>
                </div>
                <span className="rounded-md bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-300">
                  Late
                </span>
              </li>
              );
            })
          )}
        </DetailPanel>
      )}

      {detail === "absent" && data.attendance.absent_history && (
        <DetailPanel
          title={isAdmin ? "Absences & leaves" : "Days you took off"}
          subtitle={
            isAdmin
              ? `${data.attendance.total_absent_days ?? 0} day(s) across ${data.attendance.absent_history.length} record(s) since you joined`
              : `${data.attendance.total_absent_days ?? 0} day${Number(data.attendance.total_absent_days ?? 0) === 1 ? "" : "s"} over ${data.attendance.absent_history.length} time${data.attendance.absent_history.length === 1 ? "" : "s"} since you joined`
          }
          onClose={() => setDetail(null)}
        >
          {data.attendance.absent_history.length === 0 ? (
            <li className="text-sm text-slate-500">
              {isAdmin ? "No absences yet." : "You have not taken any days off yet."}
            </li>
          ) : (
            data.attendance.absent_history.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2 last:border-0"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {formatIndianDate(a.start_date)}
                    {a.end_date && a.end_date !== a.start_date && (
                      <> → {formatIndianDate(a.end_date)}</>
                    )}
                    <span className="ml-2 text-xs text-slate-500">
                      {a.days} day{Number(a.days) > 1 ? "s" : ""}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {a.leave_type || "Leave"}
                    {a.status === "pending" && (
                      <span className="ml-2 rounded-md bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                        {isAdmin ? "pending approval" : "waiting for manager"}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    <span className="text-slate-500">{isAdmin ? "Reason: " : "Why: "}</span>
                    {a.reason || <span className="italic text-slate-400 dark:text-slate-500">—</span>}
                  </div>
                </div>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                    a.status === "approved"
                      ? "bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {a.status}
                </span>
              </li>
            ))
          )}
        </DetailPanel>
      )}
      </>
      )}

      {/* Upcoming leave banner — shows approved + pending leaves that
          start today or later. Backend filters by end_date >= today
          so it auto-disappears once the leave ends. Hidden for owners
          (they're not on payroll). */}
      {!isOwner && data.leave.upcoming && data.leave.upcoming.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="mb-3 flex items-center gap-2">
            <Palmtree className="h-4 w-4 text-indigo-600 dark:text-indigo-400" strokeWidth={2} />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Your upcoming leave
            </h2>
          </div>
          <ul className="space-y-2">
            {data.leave.upcoming.map((l) => {
              const sameDay = l.start_date === l.end_date;
              const dateLabel = sameDay
                ? formatIndianDate(l.start_date)
                : `${formatIndianDate(l.start_date)} → ${formatIndianDate(l.end_date)}`;
              const days = Number(l.days);
              const approved = l.status === "approved";
              // Backend computes can_withdraw with full context:
              // status check + future/today/past comparison + for
              // today specifically, whether the employee's shift
              // has already STARTED. Frontend just renders the flag.
              const canWithdraw = !!l.can_withdraw;
              return (
                <li
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                      {(l.leave_type || "Leave") + " · " + dateLabel}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {days} day{days > 1 ? "s" : ""}
                      {l.reason && <span className="ml-2 text-slate-500">· {l.reason}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                        approved
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                      }`}
                    >
                      {approved ? "Approved" : "Waiting"}
                    </span>
                    {canWithdraw && (
                      <button
                        type="button"
                        disabled={withdrawingLeaveId === l.id}
                        onClick={() =>
                          withdrawUpcomingLeave(
                            l.id,
                            String(days),
                            l.leave_type || "leave",
                          )
                        }
                        className="rounded-lg border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                      >
                        {withdrawingLeaveId === l.id ? "Withdrawing…" : "Withdraw"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-4 sm:gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {/* Today — hide for owner */}
        {!isOwner && (
        <Card title="Today" subtitle={data.today.date}>
          <div className="mb-3 flex items-center gap-2 text-[11px]">
            <span className="rounded-md border border-slate-200 dark:border-slate-700 px-2 py-0.5 font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {shiftLabel(data.today.shift ?? "morning")}
            </span>
            {/* Cutoff time intentionally hidden from employees — Divya
                asked to keep the kitchen-team view simple. Late detection
                still works the same; staff just don't see the threshold. */}
          </div>

          {data.today.active_check_in ? (
            <div className="space-y-2">
              <div className="text-sm">
                {isAdmin ? "Checked in at" : "You started at"}{" "}
                <span
                  className={`font-semibold ${
                    data.today.is_late_today ? "text-amber-600" : "text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {new Date(data.today.active_check_in.check_in_at).toLocaleTimeString()}
                </span>
              </div>
              {data.today.is_late_today && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {isAdmin
                    ? "Late check-in — counted as a late mark this week and month."
                    : "You came late today."}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-sm text-slate-600 dark:text-slate-400">
                {isAdmin ? "Not checked in yet." : "You have not started work yet."}
              </div>
              <Link href="/attendance" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
                {isAdmin ? "Go to Attendance →" : "Open attendance →"}
              </Link>
            </div>
          )}
        </Card>
        )}

        {/* Latest payslip — admins only (owners aren't on payroll; plain
            employees see their pay via the My Pay page instead — keeps the
            dashboard clean for the kitchen team). */}
        {isAdmin && !isOwner && (
        <Card title="Latest payslip" subtitle="Most recent pay period">
          {latest ? (
            <div className="space-y-3">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                {formatIndianDate(latest.period_start)} → {formatIndianDate(latest.period_end)}
              </div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-2xl sm:text-3xl font-semibold break-all">
                  ₹{Number(latest.net).toLocaleString("en-IN")}
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-400">net</span>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <Stat label="Gross" value={`₹${Number(latest.gross).toLocaleString("en-IN")}`} />
                <Stat
                  label="Deductions"
                  value={`₹${Number(latest.deductions).toLocaleString("en-IN")}`}
                />
              </div>
              <Link
                href="/my-pay"
                className="inline-flex text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700"
              >
                View all payslips →
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-sm text-slate-600 dark:text-slate-400">
                {data.pay.has_salary_structure
                  ? "No payslip generated yet."
                  : "Salary structure not set yet."}
              </div>
              {!data.pay.has_salary_structure && isAdmin && (
                <Link
                  href="/admin/employees"
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Set my salary →
                </Link>
              )}
            </div>
          )}
        </Card>
        )}

        {/* Quick links — plain admins only. Hidden for the owner (clean
            dashboard — the top tiles cover their destinations) and for
            plain employees (who navigate via the left sidebar). */}
        {isAdmin && !isOwner && (
        <Card title="Quick links" subtitle="Common destinations">
          <ul className="space-y-2 text-sm">
            <li>
              <Link href="/attendance" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Attendance & leave →
              </Link>
            </li>
            <li>
              <Link href="/my-pay" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Personal payslips →
              </Link>
            </li>
            <li>
              <Link href="/tax" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Tax projection →
              </Link>
            </li>
            <li>
              <Link href="/reimbursements" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Reimbursements →
              </Link>
            </li>
            <li>
              <Link href="/compliance" className="text-indigo-600 dark:text-indigo-400 hover:underline">
                Labour-law compliance →
              </Link>
            </li>
          </ul>
        </Card>
        )}

        {/* Leave balance — only show when at least one type has a quota set */}
        {data.leave.usage_this_month.some((u) => u.monthly_quota || u.annual_quota) && (
          <Card
            title="Leave balance"
            subtitle="Used vs quota — month & year"
            className="sm:col-span-2"
          >
            <ul className="space-y-4 text-sm">
              {data.leave.usage_this_month.map((u) => {
                const usedM = Number(u.used_this_month);
                const quotaM = u.monthly_quota ? Number(u.monthly_quota) : null;
                const usedY = u.used_this_year ? Number(u.used_this_year) : 0;
                const quotaY = u.annual_quota ? Number(u.annual_quota) : null;
                const pctM = quotaM && quotaM > 0 ? Math.min(100, (usedM / quotaM) * 100) : 0;
                const pctY = quotaY && quotaY > 0 ? Math.min(100, (usedY / quotaY) * 100) : 0;
                return (
                  <li key={u.id} className="space-y-2">
                    <div className="flex items-baseline justify-between">
                      <span className="font-medium">{u.name}</span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-400">
                        Month {usedM}/{quotaM ?? "∞"} · Year {usedY}/{quotaY ?? "∞"}
                      </span>
                    </div>
                    <div className="space-y-1">
                      <Bar
                        label="month"
                        used={usedM}
                        quota={quotaM}
                        pct={pctM}
                      />
                      {quotaY !== null && (
                        <Bar label="year" used={usedY} quota={quotaY} pct={pctY} />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {/* Late marks list — admin/owner only. Plain employees see their
            late count in the clickable Late tile above; the cutoff time
            is intentionally hidden from them too. Tech-team cutoff is
            kept private per Divya, so we don't render it on this card
            either — it's only visible in Company settings. */}
        {isAdmin && data.attendance.late_marks_this_month > 0 && (
          <Card
            title="Late marks"
            subtitle={`${data.attendance.late_marks_this_week} this week · ${data.attendance.late_marks_this_month} this month`}
          >
            <ul className="space-y-1 text-sm">
              {data.attendance.late_dates.slice(0, 10).map((d) => (
                <li key={d} className="flex justify-between border-b border-slate-200 dark:border-slate-700 pb-1 last:border-0">
                  <span>{d}</span>
                  <span className="text-amber-600 text-xs uppercase tracking-wider">Late</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* Holidays — admins / owners only. */}
        {isAdmin && (
        <Card title="Upcoming holidays" subtitle="Company-wide">
          {holidays.length === 0 ? (
            <div className="text-sm text-slate-600 dark:text-slate-400">No holidays configured.</div>
          ) : (
            <ul className="space-y-2 text-sm">
              {holidays.slice(0, 5).map((h) => (
                <li
                  key={h.id}
                  className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2 last:border-0 last:pb-0"
                >
                  <span>{h.name}</span>
                  <span className="text-slate-600 dark:text-slate-400">{formatIndianDate(h.date)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        )}
      </div>
    </div>
  );
}

// PendingApprovalsCard removed 2026-05-18 — moved to dedicated
// /admin/approvals page. Dashboard tile links there now.


// Special tile for monthly net pay — admin can hide the number for
// privacy (e.g. screen-share situations) by clicking the eye icon.
// State persists in localStorage so the choice survives reloads.
function NetPayTile({ value }: { value: string }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setHidden(localStorage.getItem("amigo_hide_pay") === "1");
  }, []);

  function toggle() {
    const next = !hidden;
    setHidden(next);
    if (typeof window !== "undefined") {
      localStorage.setItem("amigo_hide_pay", next ? "1" : "0");
    }
  }

  return (
    <div className="relative rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-emerald-700 dark:text-emerald-300">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider opacity-80">Net pay</div>
        <button
          type="button"
          onClick={toggle}
          aria-label={hidden ? "Show salary" : "Hide salary"}
          title={hidden ? "Show salary" : "Hide salary"}
          className="text-emerald-700/70 hover:text-emerald-700"
        >
          {hidden ? (
            // Eye closed
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
              <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
              <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
              <line x1="2" y1="2" x2="22" y2="22" />
            </svg>
          ) : (
            // Eye open
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>
      <div className="mt-1 text-xl sm:text-2xl font-semibold break-all select-none">
        {hidden ? "₹••••••" : value}
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  sub,
  tone,
  arrow,
  onClick,
  active,
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: "amber" | "rose" | "emerald";
  arrow?: boolean;
  onClick?: () => void;
  active?: boolean;
}) {
  const basePalette =
    tone === "amber"
      ? "border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
      : tone === "rose"
        ? "border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
        : tone === "emerald"
          ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200";
  const palette = active
    ? "border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300"
    : basePalette;
  const interactive = onClick
    ? "cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-800 transition w-full text-left"
    : "";

  const inner = (
    <>
      {arrow && (
        <span aria-hidden className="absolute right-3 top-3 opacity-50">
          {active ? (
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
          ) : (
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
          )}
        </span>
      )}
      <div className="text-[11px] font-medium uppercase tracking-wider opacity-70">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight break-all leading-none">
        {value}
      </div>
      {sub && (
        <div className="mt-2 text-[11px] leading-snug opacity-70">{sub}</div>
      )}
    </>
  );

  const cls = `relative rounded-xl border p-4 ${palette}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${cls} ${interactive}`}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

/**
 * Skeleton dashboard shown while the first /dashboard payload is in
 * flight. Mirrors the real layout — 4 stat tiles + 2 wide cards —
 * so the page doesn't reflow when data lands. Uses animate-pulse on
 * generic slate blocks; no headers/labels because they would just
 * flash and disappear once data shows up.
 */
function DashboardSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="space-y-2">
        <div className="h-5 w-44 rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-4 w-72 rounded bg-slate-200 dark:bg-slate-800" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="h-3 w-16 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-3 h-8 w-20 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-3 h-3 w-24 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-2 h-3 w-24 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-5 space-y-2.5">
              <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3 w-5/6 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-3 w-4/6 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DetailPanel({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
        {/* Round close-icon button — feels like a real control instead
            of plain "Close ✕" text. Matches the mobile detail panel. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 transition hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-200"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-3.5 w-3.5"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      <ul className="space-y-2.5 max-h-80 overflow-y-auto">{children}</ul>
    </section>
  );
}

// Friendly label for each shift code (DB stores morning/evening/tech/ops).
// Kitchen team is the visible name on roll-call and dashboard.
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

function approvalsSubtitle(s?: ApprovalsSummary): string {
  if (!s || s.total === 0) return "company-wide";
  const parts: string[] = [];
  if (s.leaves > 0) parts.push(`${s.leaves} leave`);
  if (s.late_reviews > 0) parts.push(`${s.late_reviews} late`);
  if (s.reimbursements > 0) parts.push(`${s.reimbursements} reimb.`);
  return parts.join(" · ");
}

function Card({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 ${className}`}
    >
      {/* Card header sits above a thin slate divider so the section
          title visually anchors itself instead of floating into the
          body. Two-line layout when subtitle exists keeps the heading
          weight crisp. */}
      <div className="mb-3 border-b border-slate-100 dark:border-slate-800/60 pb-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          {title}
        </h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-slate-600 dark:text-slate-400">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

function Bar({
  label,
  used,
  quota,
  pct,
}: {
  label: string;
  used: number;
  quota: number | null;
  pct: number;
}) {
  const over = quota !== null && used > quota;
  const color = over
    ? "bg-rose-500"
    : pct > 75
      ? "bg-amber-400"
      : "bg-indigo-500";
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700">
        <div
          className={`h-full transition-all ${color}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
