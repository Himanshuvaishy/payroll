"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Calendar, Plus, X } from "lucide-react";
import {
  api,
  type Department,
  type DepartmentDetail,
  type Employee,
} from "@/lib/api";
import { PageHeader } from "@/components/page-header";
import { useAuth } from "@/lib/auth";
import { useDialog, useModalA11y } from "@/components/ui/dialog";
import { SkeletonCards } from "@/components/ui/skeleton";

// One-day "event shift" — custom timings for a particular date with
// explicitly assigned employees. See backend
// Payroll.Shifts.create_event_shift/2.
type EventShift = {
  id: number;
  code: string;
  name: string;
  emoji: string | null;
  event_date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  late_after_time: string;
  end_time: string;
  // Owner-chosen IST clock times at which the auto-snapshot SMS fires.
  // NULL ⇒ cron falls back to start_time + 1h / end_time + 1h.
  check_in_snapshot_at: string | null;
  check_out_snapshot_at: string | null;
  employee_ids: number[];
};

export default function TeamsAdminPage() {
  const { me } = useAuth();
  // HR included 2026-06-03 — Om needs to manage teams the same way
  // owners do (per Shashank). Backend already allows HR on /departments
  // mutations; the page-level guard was the only thing blocking.
  const { confirm, alert } = useDialog();
  const isAdmin =
    me?.role === "admin" || me?.role === "owner" || me?.role === "hr";

  const [teams, setTeams] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [openTeam, setOpenTeam] = useState<DepartmentDetail | null>(null);
  const [unassignedEmployees, setUnassignedEmployees] = useState<Employee[]>([]);
  const [assignSelection, setAssignSelection] = useState<Set<number>>(new Set());
  const [assignBusy, setAssignBusy] = useState(false);

  // Event shifts — one-day-only custom shifts the owner sets up for
  // special events (e.g. "Catering Saturday 10–7").
  const [showEventShift, setShowEventShift] = useState(false);
  const [eventShifts, setEventShifts] = useState<EventShift[]>([]);
  const [eventBusyId, setEventBusyId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ data: Department[] }>(`/departments`);
      setTeams(r.data);
    } finally {
      setLoading(false);
    }
  }

  async function loadEventShifts() {
    try {
      const r = await api<{ data: EventShift[] }>(`/shift-events`);
      setEventShifts(r.data);
    } catch {
      setEventShifts([]);
    }
  }

  async function removeEventShift(id: number) {
    if (
      !(await confirm({
        title: "Delete this event shift?",
        body: "This unassigns all its employees. The day's regular shifts will apply again.",
        tone: "danger",
      }))
    )
      return;
    setEventBusyId(id);
    try {
      await api(`/shift-events/${id}`, { method: "DELETE" });
      await loadEventShifts();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Could not delete");
    } finally {
      setEventBusyId(null);
    }
  }

  useEffect(() => {
    if (!me) return;
    void load();
    void loadEventShifts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  async function openMembers(teamId: number) {
    try {
      const r = await api<{ data: DepartmentDetail }>(`/departments/${teamId}`);
      setOpenTeam(r.data);
      // Also fetch employees not yet in a team (or in a different one)
      // so the admin can bulk-add them via a checkbox list.
      try {
        const er = await api<{ data: Employee[] }>(`/employees`);
        const others = er.data.filter(
          (e) => !r.data.members.some((m) => m.id === e.id)
        );
        setUnassignedEmployees(others);
      } catch {
        setUnassignedEmployees([]);
      }
      setAssignSelection(new Set());
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Could not load team");
    }
  }

  async function remove(t: Department) {
    if (
      !(await confirm({
        title: `Delete team "${t.name}"?`,
        body: "Employees currently in this team will be left with no team — their data stays intact and you can reassign them later.",
        tone: "danger",
      }))
    )
      return;
    setBusyId(t.id);
    try {
      await api(`/departments/${t.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  async function bulkAssign() {
    if (!openTeam || assignSelection.size === 0) return;
    setAssignBusy(true);
    try {
      await api(`/departments/${openTeam.id}/members`, {
        method: "POST",
        body: { employee_ids: Array.from(assignSelection) },
      });
      await openMembers(openTeam.id);
      await load();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setAssignBusy(false);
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
    <div className="space-y-4">
      <PageHeader
        title="Teams"
        subtitle={
          <>
            Group employees into departments (Kitchen, Tech, HR, etc.). Tap a team to see members or invite into it. <strong>Not the same as Shifts</strong> — those are attendance time windows (Kitchen AM, Kitchen PM, Tech, Ops).{" "}
            <Link href="/admin/shifts" className="text-indigo-600 dark:text-indigo-400 underline hover:text-indigo-700">
              Manage shifts →
            </Link>
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link
          href="/admin/employees"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Employees
        </Link>
        <Link
          href="/admin/shifts"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          Shifts
        </Link>
        <button
          onClick={() => setShowEventShift((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {showEventShift ? (
            "Cancel"
          ) : (
            <>
              <Calendar className="h-4 w-4" strokeWidth={2} /> Event shift
            </>
          )}
        </button>
        <button
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
        >
          {showNew ? (
            "Cancel"
          ) : (
            <>
              <Plus className="h-4 w-4" strokeWidth={2} /> New team
            </>
          )}
        </button>
      </div>

      {showNew && (
        <NewTeamForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      {showEventShift && (
        <NewEventShiftForm
          onCreated={async () => {
            setShowEventShift(false);
            await loadEventShifts();
          }}
        />
      )}

      {eventShifts.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="mb-3 flex items-baseline justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
            <div>
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <Calendar className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
                Upcoming event shifts
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                One-day custom shifts. Tomorrow the regular AM/PM/Tech/Ops
                shifts resume automatically.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {eventShifts.map((ev) => (
              <EventShiftCard
                key={ev.id}
                ev={ev}
                busy={eventBusyId === ev.id}
                onRemove={() => removeEventShift(ev.id)}
              />
            ))}
          </div>
        </section>
      )}

      {loading ? (
        <SkeletonCards count={4} className="grid grid-cols-1 gap-3 sm:grid-cols-2" />
      ) : teams.length === 0 ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-[13px] text-slate-500">
          No teams yet. Create your first team to start grouping employees.
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {teams.map((t) =>
            editing === t.id ? (
              <EditCard
                key={t.id}
                team={t}
                busy={busyId === t.id}
                onCancel={() => setEditing(null)}
                onSaved={async () => {
                  setEditing(null);
                  await load();
                }}
              />
            ) : (
              <TeamCard
                key={t.id}
                t={t}
                busy={busyId === t.id}
                onOpen={() => openMembers(t.id)}
                onEdit={() => setEditing(t.id)}
                onRemove={() => remove(t)}
              />
            )
          )}
        </section>
      )}

      {openTeam && (
        <TeamMembersDrawer
          team={openTeam}
          unassigned={unassignedEmployees}
          selection={assignSelection}
          assignBusy={assignBusy}
          onToggleSelect={(id) => {
            setAssignSelection((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            });
          }}
          onAssign={bulkAssign}
          onClose={() => {
            setOpenTeam(null);
            setUnassignedEmployees([]);
            setAssignSelection(new Set());
          }}
        />
      )}
    </div>
  );
}

function TeamCard({
  t,
  busy,
  onOpen,
  onEdit,
  onRemove,
}: {
  t: Department;
  busy: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={onOpen}
          className="flex-1 text-left"
        >
          <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600">
            {t.name}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {t.active_member_count ?? 0} active member(s)
            {t.code ? ` · #${t.code}` : ""}
          </div>
        </button>
      </div>
      <div className="mt-3 flex items-center justify-end gap-3 text-xs font-medium">
        <button
          disabled={busy}
          onClick={onOpen}
          className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 disabled:opacity-50"
        >
          View members →
        </button>
        <button
          disabled={busy}
          onClick={onEdit}
          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          disabled={busy}
          onClick={onRemove}
          className="text-rose-600 dark:text-rose-400 hover:text-rose-700 disabled:opacity-50"
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function NewTeamForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/departments", {
        method: "POST",
        body: { name, code: code || null },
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
      className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 md:grid-cols-3"
    >
      <label className="block md:col-span-2">
        <span className="text-xs font-medium text-slate-500">
          Team name <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Kitchen / Tech / Front desk"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-slate-500">Code (optional)</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="kit, tech, fr"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-end">
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Creating…" : "Create team"}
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
  team,
  busy,
  onCancel,
  onSaved,
}: {
  team: Department;
  busy: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { alert } = useDialog();
  const [name, setName] = useState(team.name);
  const [code, setCode] = useState(team.code || "");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`/departments/${team.id}`, {
        method: "PATCH",
        body: { name, code: code || null },
      });
      onSaved();
    } catch (e) {
      await alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/30 dark:bg-indigo-950/20 p-4">
      <div className="space-y-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Code"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] font-mono focus:border-indigo-500 focus:outline-none"
        />
      </div>
      <div className="mt-3 flex justify-end gap-3 text-xs font-medium">
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={saving || busy}
          onClick={save}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function TeamMembersDrawer({
  team,
  unassigned,
  selection,
  assignBusy,
  onToggleSelect,
  onAssign,
  onClose,
}: {
  team: DepartmentDetail;
  unassigned: Employee[];
  selection: Set<number>;
  assignBusy: boolean;
  onToggleSelect: (id: number) => void;
  onAssign: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, { open: true, onClose });
  return (
    <div
      className="fixed inset-0 z-40 bg-black/40 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className="mx-auto mt-4 max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xl sm:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Team</div>
            <h2 className="text-lg font-semibold tracking-tight">{team.name}</h2>
            {team.code && (
              <div className="text-xs text-slate-500 font-mono">#{team.code}</div>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Members ({team.members.length})
          </h3>
          <Link
            href={`/admin/employees/invite?team=${team.id}`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} /> Invite to this team
          </Link>
        </div>

        {team.members.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No members in this team yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg">
            {team.members.map((m) => (
              <li key={m.id} className="flex items-center justify-between px-3 py-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100 truncate">
                    {m.name || "—"}
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    {m.employee_code}
                    {m.designation ? ` · ${m.designation}` : ""}
                    {m.shift ? ` · ${m.shift}` : ""}
                  </div>
                </div>
                {m.status !== "active" && (
                  <span className="ml-2 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    {m.status}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        {unassigned.length > 0 && (
          <div className="mt-6">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Move existing employees into {team.name}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Tick anyone you want to move into this team. Their current team (if any) will be replaced.
            </p>
            <ul className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 border border-slate-200 dark:border-slate-800 rounded-lg">
              {unassigned.map((e) => (
                <li
                  key={e.id}
                  className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                  onClick={() => onToggleSelect(e.id)}
                >
                  <input
                    type="checkbox"
                    checked={selection.has(e.id)}
                    onChange={() => onToggleSelect(e.id)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium truncate">
                      {e.user?.name || "—"}
                    </div>
                    <div className="text-xs text-slate-500 font-mono">
                      {e.employee_code}
                      {e.department?.name ? ` · currently in ${e.department.name}` : " · no team"}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-end">
              <button
                disabled={assignBusy || selection.size === 0}
                onClick={onAssign}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
              >
                {assignBusy ? "Moving…" : `Move ${selection.size} into this team`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Event shift form + card ──────────────────────────────────────────
// Lets the owner spin up a one-day shift (custom start/end times) and
// pick exactly which employees come in. Backend creates the shift +
// per-employee day overrides in one transaction. Tomorrow the regular
// AM/PM/Tech/Ops shifts resume automatically — see backend
// Payroll.Shifts.create_event_shift/2 for the rationale.

function NewEventShiftForm({ onCreated }: { onCreated: () => void }) {
  const tomorrow = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  })();

  const [eventDate, setEventDate] = useState(tomorrow);
  const [name, setName] = useState("");
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("19:00");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const r = await api<{ data: Employee[] }>(`/employees`);
        // Only active employees can be assigned to an event.
        setEmployees(
          r.data.filter((e) => (e.status ?? "active") === "active"),
        );
      } catch {
        setEmployees([]);
      }
    })();
  }, []);

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Group by employee's default shift so the owner can pick a whole
  // team in one glance ("everyone on Kitchen AM should come").
  const grouped = (() => {
    const g: Record<string, Employee[]> = {};
    for (const e of employees) {
      const key = e.shift || "unassigned";
      (g[key] ||= []).push(e);
    }
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  })();

  function selectGroup(group: Employee[]) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const e of group) next.add(e.id);
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!eventDate) return setErr("Pick a date.");
    if (!startTime || !endTime) return setErr("Set start and end times.");
    if (startTime >= endTime) return setErr("End time must be after start.");
    if (selected.size === 0)
      return setErr("Tick at least one employee to come in.");

    setBusy(true);
    try {
      // Snapshot fire-times are intentionally not exposed in the UI.
      // Backend cron defaults to start_time + 1h / end_time + 1h, which
      // matches the recurring-shift convention. Owner-customisation can
      // be re-enabled later by sending check_in_snapshot_at /
      // check_out_snapshot_at — the columns exist (see migration
      // 20260529130000) and the cron honors them when set.
      await api(`/shift-events`, {
        method: "POST",
        body: {
          event_date: eventDate,
          name: name.trim() || `Event ${eventDate}`,
          start_time: startTime,
          end_time: endTime,
          employee_ids: Array.from(selected),
        },
      });
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create event shift");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
    >
      <div className="border-b border-slate-100 dark:border-slate-800/60 pb-2.5">
        <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <Calendar className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
          New event shift
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          A one-day shift with custom timings. Pick the date, set start &
          end, and tick the employees who should come in. Tomorrow the
          regular shifts (AM/PM/Tech/Ops) resume automatically.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs font-medium text-slate-500">
            Date *
          </span>
          <input
            type="date"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
            required
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-500">
            Label (optional)
          </span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Catering Saturday"
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-500">
            Start time *
          </span>
          <input
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
            required
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-slate-500">
            End time *
          </span>
          <input
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
            required
          />
        </label>
      </div>

      <div>
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-slate-500">
            Employees coming in * ({selected.size} selected)
          </span>
          {selected.size > 0 && (
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="text-xs text-slate-500 hover:underline"
            >
              Clear all
            </button>
          )}
        </div>
        <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40">
          {grouped.length === 0 ? (
            <p className="p-3 text-xs text-slate-500">Loading employees…</p>
          ) : (
            grouped.map(([shiftKey, list]) => (
              <div
                key={shiftKey}
                className="border-b border-slate-200 dark:border-slate-800 last:border-b-0"
              >
                <div className="flex items-center justify-between gap-2 bg-slate-100 dark:bg-slate-800 px-3 py-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {shiftKey} ({list.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => selectGroup(list)}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Select all
                  </button>
                </div>
                <ul>
                  {list.map((e) => (
                    <li
                      key={e.id}
                      onClick={() => toggle(e.id)}
                      className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(e.id)}
                        onChange={() => toggle(e.id)}
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-[13px]">
                        {e.user?.name || e.employee_code || `#${e.id}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {busy ? "Creating…" : "Create event shift"}
        </button>
      </div>
    </form>
  );
}

function EventShiftCard({
  ev,
  busy,
  onRemove,
}: {
  ev: EventShift;
  busy: boolean;
  onRemove: () => void;
}) {
  const dateLabel = (() => {
    try {
      const [y, m, d] = ev.event_date.split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      return dt.toLocaleDateString(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
      });
    } catch {
      return ev.event_date;
    }
  })();

  const timeLabel = `${ev.start_time}–${ev.end_time}`;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} />
            <h3 className="text-[13px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {ev.name}
            </h3>
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            {dateLabel} · {timeLabel}
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {ev.employee_ids.length} employee
            {ev.employee_ids.length === 1 ? "" : "s"} assigned
          </div>
        </div>
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
        >
          {busy ? "…" : "Delete"}
        </button>
      </div>
    </div>
  );
}
