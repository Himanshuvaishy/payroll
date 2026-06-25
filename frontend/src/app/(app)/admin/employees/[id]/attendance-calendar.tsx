"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useDialog } from "@/components/ui/dialog";

type DayLog = {
  id: number;
  work_date: string;
  check_in_at: string;
  check_out_at: string | null;
  review_status: "approved" | "half_day" | "absent" | "pending" | string;
  late_reason: string | null;
};

type DayLeave = {
  id: number;
  start_date: string;
  end_date: string;
  days: string;
  lop_days: string | null;
  status: string;
  reason: string | null;
  leave_type: { name: string; code: string } | null;
};

type ProfileResponse = {
  data: {
    employee: { date_of_joining: string };
    month: { start: string; end: string };
    stats: {
      present: number;
      half_day: number;
      absent: number;
      pending_review: number;
      leave_days: string;
    };
    attendance: DayLog[];
    leaves: DayLeave[];
  };
};

type Cell =
  | { kind: "before-joining"; date: string }
  | { kind: "future"; date: string }
  | { kind: "no-record"; date: string }
  | { kind: "weekend"; date: string }
  | { kind: "log"; date: string; log: DayLog }
  | { kind: "leave"; date: string; leave: DayLeave };

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function firstOfMonth(year: number, month0: number): Date {
  return new Date(year, month0, 1);
}

function lastOfMonth(year: number, month0: number): Date {
  return new Date(year, month0 + 1, 0);
}

function dateInRange(target: string, start: string, end: string): boolean {
  return target >= start && target <= end;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function AttendanceCalendar({
  employeeId,
  editable = false,
}: {
  employeeId: string;
  editable?: boolean;
}) {
  const { alert } = useDialog();
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth()); // 0-indexed
  const [data, setData] = useState<ProfileResponse["data"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<{ date: string; cell: Cell } | null>(null);
  const [marking, setMarking] = useState(false);

  async function reload() {
    const m = String(month + 1).padStart(2, "0");
    const r = await api<ProfileResponse>(
      `/employees/${employeeId}/profile?month=${year}-${m}`
    );
    setData(r.data);
  }

  useEffect(() => {
    setLoading(true);
    void reload().catch(() => setData(null)).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, year, month]);

  async function applyMark(
    status: "present" | "half_day" | "absent",
    reason: string
  ) {
    if (!editing) return;
    setMarking(true);
    try {
      await api("/admin/attendance/mark", {
        method: "POST",
        body: {
          date: editing.date,
          entries: [
            { employee_id: Number(employeeId), status, reason },
          ],
        },
      });
      setEditing(null);
      await reload();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Could not mark");
    } finally {
      setMarking(false);
    }
  }

  const cells: Cell[] = useMemo(() => {
    if (!data) return [];
    const todayStr = ymd(today);
    const dojStr = data.employee.date_of_joining;
    const last = lastOfMonth(year, month);

    const logsByDate = new Map<string, DayLog>(
      data.attendance.map((l) => [l.work_date, l])
    );

    const out: Cell[] = [];
    for (let d = 1; d <= last.getDate(); d++) {
      const date = ymd(new Date(year, month, d));

      if (dojStr && date < dojStr) {
        out.push({ kind: "before-joining", date });
        continue;
      }

      // Leave check FIRST — admin pre-marked absences/vacations apply
      // to past, present, AND future dates.
      const onLeave = data.leaves.find(
        (l) =>
          (l.status === "approved" || l.status === "pending") &&
          dateInRange(date, l.start_date, l.end_date)
      );

      if (onLeave) {
        out.push({ kind: "leave", date, leave: onLeave });
        continue;
      }

      // Real attendance log (past or today) takes precedence over future.
      const log = logsByDate.get(date);
      if (log) {
        out.push({ kind: "log", date, log });
        continue;
      }

      if (date > todayStr) {
        out.push({ kind: "future", date });
        continue;
      }

      // Weekends → soft "weekend" instead of harsh "no record"
      const dow = new Date(year, month, d).getDay();
      if (dow === 0) {
        out.push({ kind: "weekend", date });
      } else {
        out.push({ kind: "no-record", date });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, year, month]);

  // Pad start so the 1st falls on the right weekday.
  const firstDow = firstOfMonth(year, month).getDay(); // 0 = Sun
  const padding = Array.from({ length: firstDow });

  function shift(delta: number) {
    let m = month + delta;
    let y = year;
    while (m < 0) {
      m += 12;
      y -= 1;
    }
    while (m > 11) {
      m -= 12;
      y += 1;
    }
    setMonth(m);
    setYear(y);
  }

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-3">
        <button
          onClick={() => shift(-1)}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-700"
          aria-label="Previous month"
        >
          ←
        </button>
        <h3 className="text-sm sm:text-base font-semibold">
          {MONTHS[month]} {year}
        </h3>
        <button
          onClick={() => shift(1)}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-slate-700"
          aria-label="Next month"
        >
          →
        </button>
      </div>

      {loading && <div className="text-xs text-slate-500">Loading…</div>}

      {data && (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
            <Stat label="Present" value={data.stats.present} tone="emerald" />
            <Stat label="Half" value={data.stats.half_day} tone="amber" />
            <Stat label="Absent" value={data.stats.absent} tone="rose" />
            <Stat label="Pending" value={data.stats.pending_review} tone="amber" />
            <Stat
              label="Leave days"
              value={Number(data.stats.leave_days || 0)}
              tone="violet"
            />
          </div>

          <div className="grid grid-cols-7 text-center text-[11px] text-slate-500 border border-slate-200 dark:border-slate-700 rounded-t-lg overflow-hidden">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d, i) => (
              <div key={i} className="py-2 border-r border-slate-200 dark:border-slate-700 last:border-r-0 bg-white dark:bg-slate-800">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 border-x border-b border-slate-200 dark:border-slate-700 rounded-b-lg overflow-hidden">
            {padding.map((_, i) => (
              <div
                key={`pad-${i}`}
                className="aspect-square border-r border-b border-slate-200 dark:border-slate-700 last:border-r-0 bg-slate-50 dark:bg-slate-800"
              />
            ))}
            {cells.map((c, i) => (
              <CellBox
                key={c.date}
                cell={c}
                isLastCol={(padding.length + i) % 7 === 6}
                editable={editable}
                onClick={() => editable && setEditing({ date: c.date, cell: c })}
              />
            ))}
          </div>

          <Legend />
        </>
      )}

      {editing && (
        <MarkPopover
          date={editing.date}
          cell={editing.cell}
          busy={marking}
          onCancel={() => setEditing(null)}
          onApply={applyMark}
        />
      )}
    </section>
  );
}

function MarkPopover({
  date,
  cell,
  busy,
  onCancel,
  onApply,
}: {
  date: string;
  cell: Cell;
  busy: boolean;
  onCancel: () => void;
  onApply: (
    status: "present" | "half_day" | "absent",
    reason: string
  ) => Promise<void>;
}) {
  const [reason, setReason] = useState(
    cell.kind === "leave" ? cell.leave.reason || "" : ""
  );
  const d = new Date(date);
  const pretty = d.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400">Marking attendance</div>
            <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
              {pretty}
            </div>
          </div>
          <button
            onClick={onCancel}
            className="text-sm text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            ✕
          </button>
        </div>

        <label className="mt-4 block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Reason (optional)
          </span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. On leave, family wedding, sick"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </label>

        <div className="mt-4 grid grid-cols-1 gap-2">
          <ActionRow
            tone="emerald"
            title="✓ Mark Present"
            desc="Counts as a normal full working day"
            disabled={busy}
            onClick={() => onApply("present", reason)}
          />
          <ActionRow
            tone="amber"
            title="½ Mark Half day"
            desc="0.5 day leave will be created"
            disabled={busy}
            onClick={() => onApply("half_day", reason)}
          />
          <ActionRow
            tone="rose"
            title="✗ Mark Absent / On Leave"
            desc="1 day leave will be created. Use for known-in-advance leaves."
            disabled={busy}
            onClick={() =>
              onApply("absent", reason || "Pre-marked by admin")
            }
          />
        </div>
      </div>
    </div>
  );
}

function ActionRow({
  tone,
  title,
  desc,
  onClick,
  disabled,
}: {
  tone: "emerald" | "amber" | "rose";
  title: string;
  desc: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const palette: Record<string, string> = {
    emerald: "border-emerald-300 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300",
    amber: "border-amber-300 hover:bg-amber-100 text-amber-700 dark:text-amber-300",
    rose: "border-rose-300 dark:border-rose-800 hover:bg-rose-100 text-rose-700 dark:text-rose-300",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`block w-full rounded-lg border px-3 py-2.5 text-left transition disabled:opacity-50 ${palette[tone]}`}
    >
      <div className="text-sm font-medium">{title}</div>
      <div className="text-[11px] opacity-80 mt-0.5">{desc}</div>
    </button>
  );
}

function CellBox({
  cell,
  isLastCol,
  editable,
  onClick,
}: {
  cell: Cell;
  isLastCol: boolean;
  editable?: boolean;
  onClick?: () => void;
}) {
  const day = Number(cell.date.slice(8));
  const todayStr = ymd(new Date());
  const isToday = cell.date === todayStr;

  let textColor = "text-slate-600 dark:text-slate-400";
  let bg = "";
  let title = "";

  switch (cell.kind) {
    case "before-joining":
      textColor = "text-slate-400 dark:text-slate-500";
      bg = "bg-slate-50 dark:bg-slate-800";
      title = "Before joining date";
      break;
    case "future":
      textColor = "text-slate-600 dark:text-slate-400";
      bg = "bg-slate-50 dark:bg-slate-800";
      title = "Future";
      break;
    case "weekend":
      textColor = "text-slate-500";
      bg = "bg-white dark:bg-slate-800";
      title = "Sunday — off day";
      break;
    case "no-record":
      // Default-to-worked: a past weekday after joining with no leave
      // and no admin-absent counts as worked, matching the dashboard
      // and lifetime tile. Calendar tints emerald to agree visually.
      // Today still gets a darker tint so the day stands out vs the
      // confirmed-past stretch behind it.
      textColor = isToday ? "text-emerald-800" : "text-emerald-700 dark:text-emerald-300";
      title = isToday
        ? "Today (assumed present unless a leave is filed)"
        : "Assumed present — no leave on file";
      break;
    case "log": {
      const s = cell.log.review_status;
      if (s === "approved") {
        textColor = "text-emerald-700 dark:text-emerald-300";
        title = `Present · checked in ${new Date(cell.log.check_in_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
      } else if (s === "half_day") {
        textColor = "text-amber-600";
        title = "Half day";
      } else if (s === "absent") {
        textColor = "text-rose-700 dark:text-rose-300";
        title = "Marked absent (admin override)";
      } else {
        textColor = "text-amber-700 dark:text-amber-300";
        title = `Pending review — reason: ${cell.log.late_reason || "—"}`;
      }
      break;
    }
    case "leave":
      textColor = "text-rose-700 dark:text-rose-300";
      title = `Leave: ${cell.leave.reason || cell.leave.leave_type?.name || "approved"}`;
      break;
  }

  // RazorpayX-style: today highlighted with a prominent rounded border inside the cell.
  const todayBox = isToday
    ? "ring-2 ring-indigo-400/70 ring-inset rounded-md"
    : "";

  // Admin can click any cell that's not before-joining to mark / change status.
  const canEdit = editable && cell.kind !== "before-joining";
  const cls = `aspect-square flex items-center justify-center text-sm font-semibold border-b border-slate-200 dark:border-slate-700 ${
    isLastCol ? "" : "border-r border-slate-200 dark:border-slate-700"
  } ${bg} ${textColor} ${todayBox} ${canEdit ? "cursor-pointer hover:bg-indigo-50" : ""}`;

  if (canEdit) {
    return (
      <button type="button" onClick={onClick} className={cls} title={title}>
        {day}
      </button>
    );
  }

  return (
    <div className={cls} title={title}>
      {day}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "amber" | "rose" | "violet";
}) {
  const map: Record<string, string> = {
    emerald: "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    amber: "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300",
    rose: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    violet: "bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
  };
  return (
    <span className={`rounded-full px-2 py-1 ${map[tone]}`}>
      <b>{value}</b> {label}
    </span>
  );
}

function Legend() {
  const items: { color: string; label: string }[] = [
    { color: "text-emerald-700 dark:text-emerald-300", label: "Present" },
    { color: "text-amber-600", label: "Half / Pending" },
    { color: "text-rose-700 dark:text-rose-300", label: "Absent / Leave" },
    { color: "text-slate-500", label: "Sunday / No record" },
    { color: "text-slate-400 dark:text-slate-500", label: "Before joining / future" },
  ];
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className={`text-sm font-bold ${i.color}`}>•</span>
          {i.label}
        </span>
      ))}
    </div>
  );
}
