"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";

type Common = {
  id: number;
  employee: { id: number; employee_code: string; name: string | null };
  submitted_at: string;
  hours_pending: number;
};

type LeaveApproval = Common & {
  kind: "leave";
  leave_type: { id: number; name: string } | null;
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

type Approval = LeaveApproval | LateCheckInApproval | ReimbursementApproval;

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

export default function ApprovalsPage() {
  const { me } = useAuth();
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

  async function actLeave(item: LeaveApproval, action: "approve" | "reject") {
    const key = `leave-${item.id}`;
    setBusyId(key);
    try {
      await api(`/leave/requests/${item.id}/${action}`, {
        method: "POST",
        body: {},
      });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Action failed");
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
      alert(e instanceof Error ? e.message : "Action failed");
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
        const reason = window.prompt("Reject reason?") || "";
        if (!reason) {
          setBusyId(null);
          return;
        }
        await api(`/reimbursements/${item.id}/reject`, {
          method: "POST",
          body: { reason },
        });
      } else {
        await api(`/reimbursements/${item.id}/approve`, {
          method: "POST",
          body: {},
        });
      }
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Action failed");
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

  const leaves = items.filter((i): i is LeaveApproval => i.kind === "leave");
  const lateCheckIns = items.filter(
    (i): i is LateCheckInApproval => i.kind === "late_check_in"
  );
  const reimbursements = items.filter(
    (i): i is ReimbursementApproval => i.kind === "reimbursement"
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Approvals queue
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Everything that needs your decision — leaves, late check-ins, reimbursements — in one place.
          </p>
        </div>
        <div className="text-xs text-slate-500">
          {items.length} item(s) pending
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-slate-600">Loading…</p>
      ) : items.length === 0 ? (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
          <div className="text-4xl">🎉</div>
          <div className="mt-2 text-sm font-medium text-emerald-700">
            All caught up — nothing waiting on you.
          </div>
        </section>
      ) : (
        <>
          <SummaryStrip
            leaves={leaves.length}
            lateCheckIns={lateCheckIns.length}
            reimbursements={reimbursements.length}
          />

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
                    overdue={l.hours_pending >= 24}
                    hoursPending={l.hours_pending}
                    primary={
                      <>
                        <Badge tone="indigo">Leave</Badge>
                        <span className="font-semibold text-base text-slate-900">
                          {l.employee.name || l.employee.employee_code}
                        </span>
                        <span className="text-sm text-slate-600 font-mono">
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
                        <span>{l.days} day(s)</span>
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
                    overdue={l.hours_pending >= 24}
                    hoursPending={l.hours_pending}
                    primary={
                      <>
                        <Badge tone="amber">Late check-in</Badge>
                        <span className="font-semibold text-base text-slate-900">
                          {l.employee.name || l.employee.employee_code}
                        </span>
                        <span className="text-sm text-slate-600 font-mono">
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
                    overdue={c.hours_pending >= 24}
                    hoursPending={c.hours_pending}
                    primary={
                      <>
                        <Badge tone="emerald">Reimbursement</Badge>
                        <span className="font-semibold text-base text-slate-900">
                          {c.employee.name || c.employee.employee_code}
                        </span>
                        <span className="text-sm text-slate-600 font-mono">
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
                        <span className="font-semibold text-slate-900">
                          ₹{inr(c.amount)}
                        </span>
                      </>
                    }
                    secondary={c.description}
                    extraLink={
                      <Link
                        href="/reimbursements"
                        className="text-[11px] text-slate-500 hover:text-slate-700"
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
  lateCheckIns,
  reimbursements,
}: {
  leaves: number;
  lateCheckIns: number;
  reimbursements: number;
}) {
  return (
    <div className="grid grid-cols-3 gap-3">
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
  tone: "indigo" | "amber" | "emerald";
}) {
  const palette = {
    indigo: "border-indigo-200 bg-indigo-50 text-indigo-700",
    amber: "border-amber-200 bg-amber-50 text-amber-700",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
  }[tone];
  return (
    <div className={`rounded-xl border ${palette} p-4`}>
      <div className="text-[11px] uppercase tracking-wider opacity-80">
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}

function Section({
  title,
  count,
  tone,
  children,
}: {
  title: string;
  count: number;
  tone: "indigo" | "amber" | "emerald";
  children: React.ReactNode;
}) {
  const borderColor = {
    indigo: "border-indigo-200",
    amber: "border-amber-200",
    emerald: "border-emerald-200",
  }[tone];
  return (
    <section className={`rounded-2xl border ${borderColor} bg-white p-5`}>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        <span className="text-xs text-slate-500">{count} pending</span>
      </div>
      {children}
    </section>
  );
}

function ApprovalRow({
  overdue,
  hoursPending,
  primary,
  detail,
  secondary,
  extraLink,
  actions,
}: {
  overdue: boolean;
  hoursPending: number;
  primary: React.ReactNode;
  detail: React.ReactNode;
  secondary?: string | null;
  extraLink?: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50/40 p-4 text-base sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          {primary}
          {overdue && (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] uppercase tracking-wider text-rose-700">
              {hoursPending} hrs pending
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-700">
          {detail}
        </div>
        {secondary && (
          <div className="mt-1.5 truncate text-sm text-slate-700">{secondary}</div>
        )}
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
  tone: "indigo" | "amber" | "emerald";
  children: React.ReactNode;
}) {
  const palette = {
    indigo: "bg-indigo-100 text-indigo-700",
    amber: "bg-amber-100 text-amber-700",
    emerald: "bg-emerald-100 text-emerald-700",
  }[tone];
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${palette}`}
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
  tone: "emerald" | "amber" | "rose";
  busy: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const palette = {
    emerald: "bg-emerald-100 text-emerald-700 hover:bg-emerald-200",
    amber: "bg-amber-100 text-amber-700 hover:bg-amber-200",
    rose: "bg-rose-100 text-rose-700 hover:bg-rose-200",
  }[tone];
  return (
    <button
      disabled={busy}
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${palette}`}
    >
      {children}
    </button>
  );
}
