"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import {
  api,
  type Department,
  type DepartmentDetail,
  type Employee,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function TeamsAdminPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [teams, setTeams] = useState<Department[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [openTeam, setOpenTeam] = useState<DepartmentDetail | null>(null);
  const [unassignedEmployees, setUnassignedEmployees] = useState<Employee[]>([]);
  const [assignSelection, setAssignSelection] = useState<Set<number>>(new Set());
  const [assignBusy, setAssignBusy] = useState(false);

  async function load() {
    const r = await api<{ data: Department[] }>(`/departments`);
    setTeams(r.data);
  }

  useEffect(() => {
    if (!me) return;
    void load();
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
      alert(e instanceof Error ? e.message : "Could not load team");
    }
  }

  async function remove(t: Department) {
    if (
      !confirm(
        `Delete team "${t.name}"?\n\nEmployees currently in this team will be left with no team — their data stays intact and you can reassign them later.`
      )
    )
      return;
    setBusyId(t.id);
    try {
      await api(`/departments/${t.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Delete failed");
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
      alert(e instanceof Error ? e.message : "Assign failed");
    } finally {
      setAssignBusy(false);
    }
  }

  if (!me) return null;
  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-5 text-sm text-rose-700 dark:text-rose-300">
        Admin access only.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Teams</h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Group employees into departments (Kitchen, Tech, HR, etc.). Tap a team to see members or invite into it. <strong>Not the same as Shifts</strong> — those are attendance time windows (Kitchen AM, Kitchen PM, Tech, Ops).{" "}
            <Link href="/admin/shifts" className="text-indigo-600 dark:text-indigo-400 underline hover:text-indigo-700">
              Manage shifts →
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/admin/employees"
            className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            ← Employees
          </Link>
          <Link
            href="/admin/shifts"
            className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            ⚙ Shifts
          </Link>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            {showNew ? "Cancel" : "+ New team"}
          </button>
        </div>
      </div>

      {showNew && (
        <NewTeamForm
          onCreated={async () => {
            setShowNew(false);
            await load();
          }}
        />
      )}

      {teams.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-600 dark:text-slate-400">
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
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={onOpen}
          className="flex-1 text-left"
        >
          <div className="text-base font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-700">
            {t.name}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {t.active_member_count ?? 0} active member(s)
            {t.code ? ` · #${t.code}` : ""}
          </div>
        </button>
      </div>
      <div className="mt-3 flex items-center justify-end gap-3 text-xs">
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
          className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
        >
          Edit
        </button>
        <button
          disabled={busy}
          onClick={onRemove}
          className="text-rose-700 dark:text-rose-300 hover:text-rose-800 disabled:opacity-50"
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
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 md:grid-cols-3"
    >
      <label className="block md:col-span-2">
        <span className="text-xs text-slate-600 dark:text-slate-400">
          Team name <span className="text-rose-600 dark:text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="e.g. Kitchen / Tech / Front desk"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Code (optional)</span>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="kit, tech, fr"
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none"
        />
      </label>
      <div className="md:col-span-3 flex items-center justify-end">
        <button
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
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
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/30 p-5">
      <div className="space-y-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm"
        />
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Code"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-mono"
        />
      </div>
      <div className="mt-3 flex justify-end gap-3 text-xs">
        <button
          disabled={saving || busy}
          onClick={onCancel}
          className="text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          disabled={saving || busy}
          onClick={save}
          className="rounded bg-indigo-500 px-3 py-1 font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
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
  return (
    <div
      role="dialog"
      className="fixed inset-0 z-40 bg-slate-900/40 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="mx-auto mt-4 max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 sm:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-wider text-slate-500">Team</div>
            <h2 className="text-xl font-semibold">{team.name}</h2>
            {team.code && (
              <div className="text-xs text-slate-600 dark:text-slate-400 font-mono">#{team.code}</div>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Members ({team.members.length})
          </h3>
          <Link
            href={`/admin/employees/invite?team=${team.id}`}
            className="rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400"
          >
            + Invite to this team
          </Link>
        </div>

        {team.members.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No members in this team yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg">
            {team.members.map((m) => (
              <li key={m.id} className="flex items-center justify-between px-3 py-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {m.name || "—"}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                    {m.employee_code}
                    {m.designation ? ` · ${m.designation}` : ""}
                    {m.shift ? ` · ${m.shift}` : ""}
                  </div>
                </div>
                {m.status !== "active" && (
                  <span className="ml-2 rounded-full bg-slate-200 dark:bg-slate-700 px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    {m.status}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        {unassigned.length > 0 && (
          <div className="mt-6">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              Move existing employees into {team.name}
            </h3>
            <p className="mt-1 text-[11px] text-slate-500">
              Tick anyone you want to move into this team. Their current team (if any) will be replaced.
            </p>
            <ul className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg">
              {unassigned.map((e) => (
                <li
                  key={e.id}
                  className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700"
                  onClick={() => onToggleSelect(e.id)}
                >
                  <input
                    type="checkbox"
                    checked={selection.has(e.id)}
                    onChange={() => onToggleSelect(e.id)}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 dark:text-indigo-400 focus:ring-indigo-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">
                      {e.user?.name || "—"}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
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
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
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
