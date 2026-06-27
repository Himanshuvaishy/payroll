"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";
import { useDialog } from "@/components/ui/dialog";

type Common = {
  id: number;
  employee: { id: number; employee_code: string; name: string | null };
  submitted_at: string;
  hours_pending: number;
};

type LeaveApproval = Common & {
  kind: "leave";
  leave_type: { id: number; name: string; code?: string } | null;
  start_date: string;
  end_date: string;
  days: string;
  reason: string | null;
};

// Emergency leaves share the same fields as a regular leave but get
// their own kind so the UI can render them at the top with a red
// border + 🚨 pill. Backend tags rows whose leave_type.code === "EML".
type EmergencyLeaveApproval = Common & {
  kind: "emergency_leave";
  leave_type: { id: number; name: string; code?: string } | null;
  start_date: string;
  end_date: string;
  days: string;
  reason: string | null;
};

type LateCheckInApproval = Common & {
  kind: "late_check_in";
  work_date: string;
  check_in_at: string;
  late_reason: string | null;
};

type ReimbursementApproval = Common & {
  kind: "reimbursement";
  category: string;
  amount: string;
  expense_date: string | null;
  description: string | null;
};

type Approval =
  | LeaveApproval
  | EmergencyLeaveApproval
  | LateCheckInApproval
  | ReimbursementApproval;

function inr(n: number | string | undefined | null) {
  const v = Number(n ?? 0);
  return v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function formatTime(iso: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * "22/05/2026, 10:15 AM" — Indian DD/MM/YYYY plus 12-hour time with
 * AM/PM (Divya prefers AM/PM over 24-hour for the approvals queue).
 */
function formatAppliedDateTime(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const h24 = d.getHours();
  const period = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mn = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy}, ${h12}:${mn} ${period}`;
}

/**
 * Render a duration as "Xm" / "Xh Ym" / "Xd Yh" from raw milliseconds.
 *
 * We compute it client-side from `submitted_at` because the backend's
 * `hours_since` integer-divides by 3600 — so anything under one hour
 * arrives as `0` and the admin would never see real minute counts.
 * Doing the math in the browser also means the duration is fresh as
 * of page load, not stale by however long the row sat in state.
 */
function formatPendingMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  if (totalMin < 1) return "<1m";
  if (totalMin < 60) return `${totalMin}m`;
  if (totalMin < 24 * 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  const d = Math.floor(totalMin / (24 * 60));
  const h = Math.floor((totalMin % (24 * 60)) / 60);
  return h === 0 ? `${d}d` : `${d}d ${h}h`;
}

export default function ApprovalsPage() {
  const { me } = useAuth();
  const { alert, prompt, confirm } = useDialog();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [items, setItems] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: Approval[] }>("/approvals");
      setItems(r.data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!me) return;
    if (!isAdmin) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, isAdmin]);

  async function actLeave(item: LeaveApproval | EmergencyLeaveApproval, action: "approve" | "reject") {
    const key = `leave-${item.id}`;
    setBusyId(key);
    try {
      await api(`/leave/requests/${item.id}/${action}`, {
        method: "POST",
        body: {},
      });
      await load();
    } catch (e) {
      await alert({
        title: "Action failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function actLateCheckIn(
    item: LateCheckInApproval,
    decision: "approved" | "half_day" | "absent"
  ) {
    const key = `late-${item.id}`;
    setBusyId(key);
    try {
      await api(`/admin/attendance/logs/${item.id}/review`, {
        method: "POST",
        body: { decision },
      });
      await load();
    } catch (e) {
      await alert({
        title: "Action failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyId(null);
    }
  }

  // Force-approve a claim that has no bill/receipt attached. Admin-only
  // override that skips the backend's bill_required check by sending
  // { force: true }. Always behind an explicit confirm so it can't fire
  // by accident — approving an unreceipted expense is a real decision.
  // Shared by both the dedicated "Approve anyway" button and the
  // recovery path after a normal Approve trips the bill_required 422.
  async function forceApproveReimbursement(item: ReimbursementApproval) {
    const ok = await confirm({
      title: "Approve without a bill?",
      body: `This claim from ${
        item.employee.name || item.employee.employee_code
      } has no receipt attached. Approving it skips the bill requirement. This can't be undone here.`,
      confirmLabel: "Approve anyway",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!ok) return;
    const key = `reimb-${item.id}`;
    setBusyId(key);
    try {
      await api(`/reimbursements/${item.id}/approve`, {
        method: "POST",
        body: { force: true },
      });
      await load();
    } catch (e) {
      await alert({
        title: "Action failed",
        body: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function actReimbursement(
    item: ReimbursementApproval,
    action: "approve" | "reject"
  ) {
    const key = `reimb-${item.id}`;
    setBusyId(key);
    try {
      if (action === "reject") {
        const reason = await prompt({
          title: "Reject claim",
          label: "Reason",
          multiline: true,
          required: true,
        });
        // null => admin cancelled the dialog; abort without rejecting.
        if (reason === null) {
          setBusyId(null);
          return;
        }
        await api(`/reimbursements/${item.id}/reject`, {
          method: "POST",
          body: { reason },
        });
      } else {
        // Normal approve sends no force flag — the backend enforces the
        // bill requirement and returns 422 { error: "bill_required" }
        // when there's no receipt. We catch that one case below and
        // offer the explicit override instead of a bare error.
        await api(`/reimbursements/${item.id}/approve`, {
          method: "POST",
          body: {},
        });
      }
      await load();
    } catch (e) {
      // Bill-required block on a normal approve → offer the override
      // path right where the failure happened, rather than a dead-end
      // error toast. forceApproveReimbursement runs its own confirm.
      if (
        action === "approve" &&
        e instanceof ApiError &&
        e.status === 422 &&
        typeof e.body === "object" &&
        (e.body as Record<string, unknown>).error === "bill_required"
      ) {
        setBusyId(null);
        await forceApproveReimbursement(item);
        return;
      }
      await alert({
        title: "Action failed",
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
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
        Admin access only.
      </div>
    );
  }

  const emergencyLeaves = items.filter(
    (i): i is EmergencyLeaveApproval => i.kind === "emergency_leave"
  );
  const leaves = items.filter((i): i is LeaveApproval => i.kind === "leave");
  const lateCheckIns = items.filter(
    (i): i is LateCheckInApproval => i.kind === "late_check_in"
  );
  const reimbursements = items.filter(
    (i): i is ReimbursementApproval => i.kind === "reimbursement"
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Approvals queue
          </h1>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Everything that needs your decision — leaves, late check-ins, reimbursements — in one place.
          </p>
        </div>
        <div className="shrink-0 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs text-slate-500">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {items.length}
          </span>{" "}
          pending
        </div>
      </div>

      {loading ? (
        <ApprovalsSkeleton />
      ) : items.length === 0 ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" strokeWidth={2} />
          <div className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            All caught up
          </div>
          <p className="mt-1 text-[13px] text-slate-500">
            Nothing waiting on you right now. Take a breath.
          </p>
        </section>
      ) : (
        <>
          <SummaryStrip
            leaves={leaves.length}
            emergencyLeaves={emergencyLeaves.length}
            lateCheckIns={lateCheckIns.length}
            reimbursements={reimbursements.length}
          />

          {/* Emergency leaves first — loud red section above everything
              else so the admin can't miss them. Same approve/reject
              actions as regular leaves (it's the same backend row);
              the visual difference is the red border + 🚨 pill. */}
          {emergencyLeaves.length > 0 && (
            <Section
              title="Emergency leaves"
              count={emergencyLeaves.length}
              tone="rose"
            >
              <ul className="space-y-2">
                {emergencyLeaves.map((l) => (
                  <ApprovalRow
                    key={`emergency-${l.id}`}
                    overdueThresholdHours={1}
                    submittedAt={l.submitted_at}
                    primary={
                      <>
                        <Badge tone="rose">
                          <AlertTriangle className="h-3 w-3" strokeWidth={2} /> Urgent
                        </Badge>
                        <span className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                          {l.employee.name || l.employee.employee_code}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {l.employee.employee_code}
                        </span>
                      </>
                    }
                    detail={
                      <>
                        <span className="font-medium text-rose-700 dark:text-rose-300">Emergency leave</span>
                        <span>·</span>
                        <span>
                          {formatIndianDate(l.start_date)}
                          {l.start_date !== l.end_date
                            ? ` → ${formatIndianDate(l.end_date)}`
                            : ""}
                        </span>
                        <span>·</span>
                        <span>{fmtDays(l.days)} day(s)</span>
                      </>
                    }
                    secondary={l.reason}
                    actions={
                      <>
                        <ActionButton
                          tone="emerald"
                          busy={busyId === `leave-${l.id}`}
                          onClick={() => actLeave(l, "approve")}
                        >
                          Approve
                        </ActionButton>
                        <ActionButton
                          tone="rose"
                          busy={busyId === `leave-${l.id}`}
                          onClick={() => actLeave(l, "reject")}
                        >
                          Reject
                        </ActionButton>
                      </>
                    }
                  />
                ))}
              </ul>
            </Section>
          )}

          {leaves.length > 0 && (
            <Section
              title="Leave requests"
              count={leaves.length}
              tone="indigo"
            >
              <ul className="space-y-2">
                {leaves.map((l) => (
                  <ApprovalRow
                    key={`leave-${l.id}`}
                    overdueThresholdHours={24}
                    submittedAt={l.submitted_at}
                    primary={
                      <>
                        <Badge tone="indigo">Leave</Badge>
                        <span className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                          {l.employee.name || l.employee.employee_code}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {l.employee.employee_code}
                        </span>
                      </>
                    }
                    detail={
                      <>
                        <span>{l.leave_type?.name}</span>
                        <span>·</span>
                        <span>
                          {formatIndianDate(l.start_date)} → {formatIndianDate(l.end_date)}
                        </span>
                        <span>·</span>
                        <span>{fmtDays(l.days)} day(s)</span>
                      </>
                    }
                    secondary={l.reason}
                    actions={
                      <>
                        <ActionButton
                          tone="emerald"
                          busy={busyId === `leave-${l.id}`}
                          onClick={() => actLeave(l, "approve")}
                        >
                          Approve
                        </ActionButton>
                        <ActionButton
                          tone="rose"
                          busy={busyId === `leave-${l.id}`}
                          onClick={() => actLeave(l, "reject")}
                        >
                          Reject
                        </ActionButton>
                      </>
                    }
                  />
                ))}
              </ul>
            </Section>
          )}

          {lateCheckIns.length > 0 && (
            <Section
              title="Late check-ins"
              count={lateCheckIns.length}
              tone="amber"
            >
              <ul className="space-y-2">
                {lateCheckIns.map((l) => (
                  <ApprovalRow
                    key={`late-${l.id}`}
                    overdueThresholdHours={24}
                    submittedAt={l.submitted_at}
                    primary={
                      <>
                        <Badge tone="amber">Late check-in</Badge>
                        <span className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                          {l.employee.name || l.employee.employee_code}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {l.employee.employee_code}
                        </span>
                      </>
                    }
                    detail={
                      <>
                        <span>{formatIndianDate(l.work_date)}</span>
                        <span>·</span>
                        <span>checked in {formatTime(l.check_in_at)}</span>
                      </>
                    }
                    secondary={l.late_reason}
                    actions={
                      <>
                        <ActionButton
                          tone="emerald"
                          busy={busyId === `late-${l.id}`}
                          onClick={() => actLateCheckIn(l, "approved")}
                        >
                          Full day
                        </ActionButton>
                        <ActionButton
                          tone="amber"
                          busy={busyId === `late-${l.id}`}
                          onClick={() => actLateCheckIn(l, "half_day")}
                        >
                          Half day
                        </ActionButton>
                        <ActionButton
                          tone="rose"
                          busy={busyId === `late-${l.id}`}
                          onClick={() => actLateCheckIn(l, "absent")}
                        >
                          Absent
                        </ActionButton>
                      </>
                    }
                  />
                ))}
              </ul>
            </Section>
          )}

          {reimbursements.length > 0 && (
            <Section
              title="Reimbursement claims"
              count={reimbursements.length}
              tone="emerald"
            >
              <ul className="space-y-2">
                {reimbursements.map((c) => (
                  <ApprovalRow
                    key={`reimb-${c.id}`}
                    overdueThresholdHours={24}
                    submittedAt={c.submitted_at}
                    primary={
                      <>
                        <Badge tone="emerald">Reimbursement</Badge>
                        <span className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                          {c.employee.name || c.employee.employee_code}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {c.employee.employee_code}
                        </span>
                      </>
                    }
                    detail={
                      <>
                        <span>{c.category}</span>
                        <span>·</span>
                        <span>{formatIndianDate(c.expense_date)}</span>
                        <span>·</span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          ₹{inr(c.amount)}
                        </span>
                      </>
                    }
                    secondary={c.description}
                    extraLink={
                      <Link
                        href="/reimbursements"
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Open details →
                      </Link>
                    }
                    actions={
                      <>
                        <ActionButton
                          tone="emerald"
                          busy={busyId === `reimb-${c.id}`}
                          onClick={() => actReimbursement(c, "approve")}
                        >
                          Approve
                        </ActionButton>
                        <ActionButton
                          tone="rose"
                          busy={busyId === `reimb-${c.id}`}
                          onClick={() => actReimbursement(c, "reject")}
                        >
                          Reject
                        </ActionButton>
                        {/* Secondary override — lets an admin clear a claim
                            that has no receipt. Deliberately quiet (slate,
                            full-width on a wrapped row) so it never competes
                            with the primary Approve. Confirms before firing. */}
                        <ActionButton
                          tone="slate"
                          busy={busyId === `reimb-${c.id}`}
                          onClick={() => forceApproveReimbursement(c)}
                        >
                          Approve anyway (no bill)
                        </ActionButton>
                      </>
                    }
                  />
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

function SummaryStrip({
  leaves,
  emergencyLeaves,
  lateCheckIns,
  reimbursements,
}: {
  leaves: number;
  emergencyLeaves: number;
  lateCheckIns: number;
  reimbursements: number;
}) {
  // Show the emergency tile only when it has count > 0 so the strip
  // stays a clean 3-col on quiet days. When emergency exists, slide
  // it to the front in a 4-col layout.
  const showEmergency = emergencyLeaves > 0;
  return (
    <div className={`grid gap-3 ${showEmergency ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-3"}`}>
      {showEmergency && <Tile label="Emergency" value={emergencyLeaves} tone="rose" />}
      <Tile label="Leaves" value={leaves} tone="indigo" />
      <Tile label="Late check-ins" value={lateCheckIns} tone="amber" />
      <Tile label="Reimbursements" value={reimbursements} tone="emerald" />
    </div>
  );
}

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "indigo" | "amber" | "emerald" | "rose";
}) {
  const dot = {
    indigo: "bg-indigo-500",
    amber: "bg-amber-500",
    emerald: "bg-emerald-500",
    rose: "bg-rose-500",
  }[tone];
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{value}</div>
    </div>
  );
}

// Backend ships leave.days as a Decimal-string ("1.0", "1.50") for
// some rows and as an int-string ("1") for others. fmtDays normalises
// both to a single human-readable form: "1", "1.5", "0.5". Same helper
// also lives in /admin/employees/[id]/page.tsx — both spots are kept
// in-file deliberately so there's no shared-util file to bikeshed.
function fmtDays(n: number | string | null | undefined): string {
  if (n == null) return "0";
  const num = typeof n === "number" ? n : parseFloat(n);
  if (!Number.isFinite(num)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(parseFloat(num.toFixed(2)));
}

function Section({
  title,
  count,
  tone,
  children,
}: {
  title: string;
  count: number;
  tone: "indigo" | "amber" | "emerald" | "rose";
  children: React.ReactNode;
}) {
  const borderColor = {
    indigo: "border-slate-200 dark:border-slate-800",
    amber: "border-slate-200 dark:border-slate-800",
    emerald: "border-slate-200 dark:border-slate-800",
    // Rose for the emergency-leaves section — a coloured hairline cue
    // so the admin reads "urgent" before reading the heading.
    rose: "border-rose-300 dark:border-rose-900",
  }[tone];
  return (
    <section className={`rounded-xl border ${borderColor} bg-white dark:bg-slate-900 p-4`}>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
        <span className="text-xs text-slate-500">{count} pending</span>
      </div>
      {children}
    </section>
  );
}

function ApprovalRow({
  overdueThresholdHours,
  submittedAt,
  primary,
  detail,
  secondary,
  extraLink,
  actions,
}: {
  /** How many hours of waiting flip this row into "overdue" styling.
   *  24 for normal leaves/reimbursements/late-check-ins; 1 for
   *  emergency leaves so they go red almost immediately. */
  overdueThresholdHours: number;
  submittedAt: string;
  primary: React.ReactNode;
  detail: React.ReactNode;
  secondary?: string | null;
  extraLink?: React.ReactNode;
  actions: React.ReactNode;
}) {
  const submittedMs = new Date(submittedAt).getTime();
  const pendingMs = Number.isFinite(submittedMs) ? Date.now() - submittedMs : 0;
  const overdue = pendingMs >= overdueThresholdHours * 3600_000;

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {primary}
          {overdue && (
            <span className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              Overdue
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-slate-600 dark:text-slate-300">
          {detail}
        </div>
        {secondary && (
          <div className="mt-1.5 truncate text-[13px] text-slate-600 dark:text-slate-300">{secondary}</div>
        )}
        {/* Applied-at + pending duration. Shown on EVERY row so admins
            see when the request was filed and how long it's been
            waiting at a glance — not only after the overdue
            threshold. Per Divya's 2026-05-22 ask. */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span>Applied {formatAppliedDateTime(submittedAt)}</span>
          <span>·</span>
          <span className={overdue ? "font-semibold text-rose-700 dark:text-rose-300" : ""}>
            pending {formatPendingMs(pendingMs)}
          </span>
        </div>
        {extraLink && <div className="mt-1.5">{extraLink}</div>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </li>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "indigo" | "amber" | "emerald" | "rose";
  children: React.ReactNode;
}) {
  const palette = {
    indigo: "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300",
    amber: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300",
    emerald: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300",
    rose: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${palette}`}
    >
      {children}
    </span>
  );
}

function ActionButton({
  tone,
  busy,
  onClick,
  children,
}: {
  tone: "emerald" | "amber" | "rose" | "slate";
  busy: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const palette = {
    emerald: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60",
    amber: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60",
    rose: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60",
    // Quiet/secondary — used for the "Approve anyway (no bill)" override
    // so it reads as subordinate to the primary emerald Approve.
    slate: "border border-slate-200 dark:border-slate-700 bg-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800",
  }[tone];
  return (
    <button
      disabled={busy}
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${palette}`}
    >
      {children}
    </button>
  );
}

/**
 * Pulse-animated approvals skeleton that hydrates in place once the
 * /approvals payload lands. Mirrors the SummaryStrip + a couple of
 * section placeholders so the admin's eye lands in the right place.
 */
function ApprovalsSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-2 h-6 w-10 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
      {[0, 1].map((i) => (
        <div
          key={i}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="h-4 w-32 rounded bg-slate-200 dark:bg-slate-800" />
          <div className="mt-4 space-y-3">
            {[0, 1].map((j) => (
              <div key={j} className="flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <div className="h-8 w-8 rounded-full bg-slate-200 dark:bg-slate-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                </div>
                <div className="h-7 w-16 rounded-md bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
