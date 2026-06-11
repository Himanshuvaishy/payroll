"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, type Employee } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { AddManualForm } from "./add-manual-form";

type EmployeeFilter = "active" | "kitchen" | "tech" | "ops" | "ex";

// Whitelist of values the `?show=` URL param will honour. Anything
// else falls back to the default "active" view. Guards against a
// stray query param breaking the dropdown.
const VALID_FILTERS: EmployeeFilter[] = ["active", "kitchen", "tech", "ops", "ex"];

function emptyMessageForFilter(f: EmployeeFilter): string {
  switch (f) {
    case "kitchen":
      return "No active Kitchen team members.";
    case "tech":
      return "No active Tech team members.";
    case "ops":
      return "No active Ops team members.";
    case "ex":
      return "No ex-employees.";
    case "active":
    default:
      return "No active employees.";
  }
}

function normalizeIndianPhone(raw: string): string {
  const v = (raw || "").trim().replace(/[\s\-()]/g, "");
  if (!v) return v;
  if (v.startsWith("+")) return v;
  if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
  if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
  if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
  return v;
}

type Invitation = {
  id: number;
  email: string | null;
  name?: string;
  role: string;
  employee_code?: string;
  expires_at: string;
  accepted_at?: string;
  created_at: string;
};

type EditState = {
  id: number;
  name: string;
  email: string;
  phone: string;
  employee_code: string;
  date_of_joining: string;
  // ISO YYYY-MM-DD; empty string means "not on probation" / clear it.
  // Sent through to PATCH /employees/:id which already accepts the field.
  probation_end_date: string;
  pan: string;
  status: string;
  shift: string;
};

type InviteFormState = {
  email: string;
  name: string;
  phone: string;
  role: "employee" | "manager" | "hr" | "admin";
  employee_code: string;
  date_of_joining: string;
};

const emptyInvite: InviteFormState = {
  email: "",
  name: "",
  phone: "",
  role: "employee",
  employee_code: "",
  date_of_joining: new Date().toISOString().slice(0, 10),
};

type InviteSuccess = {
  email: string | null;
  phone?: string;
  url: string;
  smsSent: boolean;
};

export default function EmployeesAdminPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [items, setItems] = useState<Employee[]>([]);
  const [pending, setPending] = useState<Invitation[]>([]);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [inviting, setInviting] = useState<InviteFormState | null>(null);
  const [success, setSuccess] = useState<InviteSuccess | null>(null);
  const [busy, setBusy] = useState(false);
  // Manual add — for employees WITHOUT their own phone (kitchen staff
  // who mark attendance on the shared kiosk). No invite link involved;
  // the owner/admin types their details and the employee exists
  // immediately. Himanshu 2026-06-11.
  const [addingManual, setAddingManual] = useState(false);
  // Which slice of employees the list is showing. "active" (default)
  // is everyone with status=active; team filters narrow further by
  // shift code; "ex" shows former employees (status != active).
  //
  // Initial value comes from ?show= in the URL so:
  //   * Bookmarks / direct links to /admin/employees?show=ex work.
  //   * Browser BACK from a detail page restores the same filter
  //     (the URL we left from was already /admin/employees?show=ex).
  //   * "Back to list" Link on the detail page passes the filter
  //     forward as ?show=… and lands us right back where we were.
  // Updates to `filter` after mount push the value back into the URL
  // via router.replace so subsequent View clicks always carry the
  // current filter forward. Added 2026-06-04 per Himanshu — admins
  // were losing context every time they drilled into an ex-employee.
  const [filter, setFilter] = useState<EmployeeFilter>(() => {
    const raw = searchParams?.get("show");
    return raw && (VALID_FILTERS as string[]).includes(raw)
      ? (raw as EmployeeFilter)
      : "active";
  });

  // Push the current filter into the URL whenever it changes. Uses
  // replace (not push) so the back stack stays clean — filter toggles
  // shouldn't create extra history entries.
  useEffect(() => {
    const sp = new URLSearchParams(Array.from(searchParams?.entries() ?? []));
    if (filter === "active") {
      sp.delete("show");
    } else {
      sp.set("show", filter);
    }
    const qs = sp.toString();
    const next = qs ? `/admin/employees?${qs}` : "/admin/employees";
    router.replace(next, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  // Build the detail-page href for a given employee, carrying the
  // current filter forward as ?from=… so the detail page's "Back to
  // list" link can land us back on the same filtered view. Filter
  // stays in the URL ALSO via browser back navigation (history
  // preserves the ?show=… we left from), but the explicit "Back to
  // list" Link needs the hint because it's a fresh navigation, not
  // a history pop. Added 2026-06-04.
  const detailHref = (id: number) =>
    filter === "active"
      ? `/admin/employees/${id}`
      : `/admin/employees/${id}?from=${filter}`;

  async function load() {
    const [emps, invs] = await Promise.all([
      api<{ data: Employee[] }>("/employees"),
      api<{ data: Invitation[] }>("/invitations").catch(() => ({ data: [] })),
    ]);
    setItems(emps.data);
    setPending(invs.data.filter((i) => !i.accepted_at));
  }

  useEffect(() => {
    void load();

    // Auto-refresh: poll every 20 s, and refresh when window regains focus
    // (admins coming back to the tab should see invitee acceptances right away)
    const intervalId = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 20_000);

    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  // Shift code → team mapping. Kept here so the dropdown labels and
  // the filter predicate can't drift apart.
  const KITCHEN_SHIFTS = ["morning", "evening", "late_night"];
  const TECH_SHIFTS = ["tech"];
  const OPS_SHIFTS = ["ops"];

  const activeOnly = items.filter((e) => e.status === "active");
  const archivedCount = items.filter((e) => e.status !== "active").length;
  const kitchenCount = activeOnly.filter((e) =>
    KITCHEN_SHIFTS.includes(e.shift || "")
  ).length;
  const techCount = activeOnly.filter((e) =>
    TECH_SHIFTS.includes(e.shift || "")
  ).length;
  const opsCount = activeOnly.filter((e) =>
    OPS_SHIFTS.includes(e.shift || "")
  ).length;

  const visibleItems = (() => {
    switch (filter) {
      case "ex":
        return items.filter((e) => e.status !== "active");
      case "kitchen":
        return activeOnly.filter((e) => KITCHEN_SHIFTS.includes(e.shift || ""));
      case "tech":
        return activeOnly.filter((e) => TECH_SHIFTS.includes(e.shift || ""));
      case "ops":
        return activeOnly.filter((e) => OPS_SHIFTS.includes(e.shift || ""));
      case "active":
      default:
        return activeOnly;
    }
  })();

  function startEdit(e: Employee) {
    setEditing({
      id: e.id,
      name: e.user?.name || "",
      email: e.user?.email || "",
      phone: e.user?.phone || "",
      employee_code: e.employee_code,
      date_of_joining: e.date_of_joining,
      probation_end_date: e.probation_end_date || "",
      pan: e.pan || "",
      status: e.status,
      shift: (e as Employee & { shift?: string }).shift || "morning",
    });
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    try {
      // Normalise "" → null for the optional probation date so the
      // backend stores a real NULL when the admin clears the field
      // instead of trying to parse an empty string as a date.
      const body = {
        ...editing,
        probation_end_date: editing.probation_end_date || null,
      };
      await api(`/employees/${editing.id}`, { method: "PATCH", body });
      setEditing(null);
      await load();
    } catch (err) {
      alert("Save failed: " + (err instanceof Error ? err.message : "unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    if (!inviting) return;
    setBusy(true);
    try {
      const phone = normalizeIndianPhone(inviting.phone);
      const email = inviting.email.trim();
      const payload = { ...inviting, phone, email: email || null };

      const res = await api<{
        data: Invitation & { phone?: string };
        invite_url: string;
        sms_sent: boolean;
      }>("/invitations", { method: "POST", body: payload });
      setSuccess({
        email: res.data.email,
        phone: inviting.phone,
        url: res.invite_url,
        smsSent: res.sms_sent,
      });
      setInviting(null);
      await load();
    } catch (err) {
      alert("Invite failed: " + (err instanceof Error ? err.message : "unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (
      !confirm(
        "Remove this employee?\n\n• They lose access immediately\n• Records are preserved (Indian payroll law)\n• Restore via the 'Ex. Employees' filter"
      )
    )
      return;
    setBusy(true);
    try {
      await api(`/employees/${id}`, { method: "DELETE" });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function reactivate(id: number) {
    setBusy(true);
    try {
      await api(`/employees/${id}/reactivate`, { method: "POST" });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(id: number) {
    if (!confirm("Cancel this invitation?")) return;
    setBusy(true);
    try {
      await api(`/invitations/${id}`, { method: "DELETE" });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        {/* Consistent page header — gradient accent bar matches the
            rest of the admin shell (/dashboard, /attendance,
            /admin/approvals). */}
        <div className="flex items-start gap-3 min-w-0">
          <span
            aria-hidden
            className="mt-1.5 hidden h-6 w-1.5 shrink-0 rounded-full bg-gradient-to-b from-indigo-500 to-indigo-300 sm:block"
          />
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
              Employees
            </h1>
            <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
              Manage your team — invite, edit, archive.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span className="hidden sm:inline">Show</span>
            <select
              value={filter}
              onChange={(e) =>
                setFilter(e.target.value as typeof filter)
              }
              className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-300 focus:border-indigo-500 focus:outline-none"
            >
              <option value="active">All Employees ({activeOnly.length})</option>
              <option value="kitchen">Kitchen Team ({kitchenCount})</option>
              <option value="tech">Tech Team ({techCount})</option>
              <option value="ops">Ops Team ({opsCount})</option>
              {archivedCount > 0 && (
                <option value="ex">Ex. Employees ({archivedCount})</option>
              )}
            </select>
          </label>
          <Link
            href="/admin/employees/import"
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            📁 Import Excel
          </Link>
          <Link
            href="/admin/teams"
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            👥 Teams
          </Link>
          <button
            onClick={() => setAddingManual(true)}
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            title="Register a new employee directly — for staff without their own phone, no invite link needed"
          >
            ✍️ Add new employee
          </button>
          <Link
            href="/admin/employees/invite"
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            + Invite employee
          </Link>
        </div>
      </div>

      {success && <SuccessBanner success={success} onClose={() => setSuccess(null)} />}

      {addingManual && (
        <AddManualForm
          onClose={() => setAddingManual(false)}
          onCreated={() => {
            setAddingManual(false);
            void load();
          }}
        />
      )}

      {inviting && (
        <InviteForm
          state={inviting}
          setState={setInviting}
          onSubmit={sendInvite}
          onCancel={() => setInviting(null)}
          busy={busy}
        />
      )}

      {editing && (
        <EditForm
          state={editing}
          setState={setEditing}
          onSubmit={saveEdit}
          onCancel={() => setEditing(null)}
          busy={busy}
        />
      )}

      {pending.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm">
          <div className="mb-4 border-b border-slate-100 dark:border-slate-700/60 pb-3">
            <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Pending invitations
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {pending.length} sent · waiting for accept
            </p>
          </div>

          {/* MOBILE — card list. The desktop table forced a 560 px
              horizontal scroll on phones; cards stack each invite
              cleanly at any width. */}
          <ul className="space-y-2 sm:hidden">
            {pending.map((inv) => (
              <li
                key={`m-inv-${inv.id}`}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-700/40 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-slate-900 dark:text-slate-100 truncate">
                      {inv.email || <span className="text-slate-500">No email</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] uppercase tracking-wider text-slate-500">
                      {inv.role}
                    </div>
                  </div>
                  <button
                    onClick={() => revokeInvite(inv.id)}
                    className="rounded-md bg-rose-100 dark:bg-rose-950 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300"
                  >
                    Cancel
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                  <span>Sent {formatIndianDate(inv.created_at)}</span>
                  <span>Expires {formatIndianDate(inv.expires_at)}</span>
                </div>
              </li>
            ))}
          </ul>

          {/* DESKTOP — table, only past sm where horizontal space exists. */}
          <div className="hidden sm:block overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2">Email</th>
                  <th className="pb-2">Role</th>
                  <th className="pb-2">Sent</th>
                  <th className="pb-2">Expires</th>
                  <th className="pb-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((inv) => (
                  <tr key={inv.id} className="border-b border-slate-200/50">
                    <td className="py-2 text-sm">{inv.email || <span className="text-slate-500">—</span>}</td>
                    <td className="py-2 text-xs uppercase tracking-wider">{inv.role}</td>
                    <td className="py-2 text-slate-600 dark:text-slate-400 text-sm">
                      {formatIndianDate(inv.created_at)}
                    </td>
                    <td className="py-2 text-slate-600 dark:text-slate-400 text-sm">
                      {formatIndianDate(inv.expires_at)}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => revokeInvite(inv.id)}
                        className="text-xs text-rose-700 dark:text-rose-300 hover:text-rose-700"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        <h2 className="mb-3 text-sm font-semibold">
          {{
            active: "Active Employees",
            kitchen: "Kitchen Team",
            tech: "Tech Team",
            ops: "Ops Team",
            ex: "Ex. Employees",
          }[filter]}
        </h2>

        {/* Mobile cards */}
        <ul className="space-y-2 sm:hidden">
          {visibleItems.length === 0 ? (
            <li className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-center text-sm text-slate-500">
              {items.length === 0
                ? 'No employees yet — tap "+ Invite employee" to get started.'
                : emptyMessageForFilter(filter)}
            </li>
          ) : (
            visibleItems.map((e) => (
              <li
                key={e.id}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3"
              >
                <Link href={detailHref(e.id)} className="block">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {e.user?.name || "—"}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                        <span className="font-mono">{e.employee_code}</span>
                        <span>·</span>
                        <span>{e.designation?.title || e.department?.name || "Employee"}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {e.user?.email}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                        e.status === "active"
                          ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                          : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {e.status}
                    </span>
                  </div>
                  <div className="mt-2 text-[11px] text-slate-500">
                    Joined {formatIndianDate(e.date_of_joining)}
                  </div>
                </Link>
                <div className="mt-2 flex gap-2 border-t border-slate-200 dark:border-slate-700 pt-2">
                  <button
                    onClick={() => startEdit(e)}
                    className="flex-1 rounded-md bg-indigo-100 dark:bg-indigo-950 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100"
                  >
                    Edit
                  </button>
                  {e.status === "active" ? (
                    <button
                      onClick={() => remove(e.id)}
                      className="flex-1 rounded-md bg-rose-100 dark:bg-rose-950 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      onClick={() => reactivate(e.id)}
                      className="flex-1 rounded-md bg-emerald-100 dark:bg-emerald-950 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                    >
                      Restore
                    </button>
                  )}
                </div>
              </li>
            ))
          )}
        </ul>

        {/* Desktop table */}
        <div className="hidden sm:block overflow-x-auto -mx-5 px-5"><table className="w-full text-sm min-w-[720px]">
          <thead className="border-b border-slate-200 dark:border-slate-700 text-left text-xs uppercase tracking-wider text-slate-500">
            <tr>
              <th className="pb-2">Code</th>
              <th className="pb-2">Name</th>
              <th className="pb-2">Department</th>
              <th className="pb-2">Designation</th>
              <th className="pb-2">Joined</th>
              <th className="pb-2">Status</th>
              <th className="pb-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleItems.length === 0 && (
              <tr>
                <td colSpan={7} className="py-6 text-center text-sm text-slate-500">
                  {items.length === 0
                    ? 'No employees yet — click "+ Invite employee" to get started.'
                    : emptyMessageForFilter(filter)}
                </td>
              </tr>
            )}
            {visibleItems.map((e) => (
              <tr
                key={e.id}
                className="border-b border-slate-200/50 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                onClick={(ev) => {
                  if ((ev.target as HTMLElement).closest("button, a")) return;
                  router.push(detailHref(e.id));
                }}
              >
                <td className="py-2 font-mono text-sm">{e.employee_code}</td>
                <td className="py-2">
                  <div className="flex items-center gap-2.5">
                    <EmployeeAvatar
                      name={e.user?.name || e.employee_code}
                      avatarUrl={e.user?.avatar_url ?? null}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-base text-slate-900 dark:text-slate-100 truncate">{e.user?.name}</div>
                      <div className="text-sm text-slate-600 dark:text-slate-400 truncate">{e.user?.email}</div>
                    </div>
                  </div>
                </td>
                <td className="py-2">{e.department?.name || "—"}</td>
                <td className="py-2">{e.designation?.title || "—"}</td>
                <td className="py-2 text-sm text-slate-600 dark:text-slate-400">{formatIndianDate(e.date_of_joining)}</td>
                <td className="py-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                      e.status === "active"
                        ? "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
                        : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    {e.status}
                  </span>
                </td>
                <td className="py-2 text-right">
                  <Link
                    href={detailHref(e.id)}
                    className="text-xs text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 mr-3"
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    View
                  </Link>
                  <button
                    onClick={(ev) => { ev.stopPropagation(); startEdit(e); }}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 mr-3"
                  >
                    Edit
                  </button>
                  {e.status === "active" ? (
                    <button
                      onClick={(ev) => { ev.stopPropagation(); remove(e.id); }}
                      className="text-xs text-rose-700 dark:text-rose-300 hover:text-rose-700"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      onClick={(ev) => { ev.stopPropagation(); reactivate(e.id); }}
                      className="text-xs text-emerald-700 dark:text-emerald-300 hover:text-emerald-700"
                    >
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}

function SuccessBanner({
  success,
  onClose,
}: {
  success: InviteSuccess;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(success.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5">
      <div className="flex items-start justify-between">
        <div>
          <h3 className="font-medium text-emerald-700 dark:text-emerald-300">
            Invitation created for {success.email || success.phone || "employee"}
          </h3>
          <p className="mt-1 text-xs text-emerald-700/70">
            {success.smsSent
              ? `SMS sent to ${success.phone ?? "their phone"}. They'll receive a link to set their password.`
              : "SMS could not be sent — copy the link below and share it manually."}
          </p>
        </div>
        <button onClick={onClose} className="text-xs text-emerald-700/60 hover:text-emerald-700">
          Dismiss
        </button>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <code className="flex-1 rounded-lg bg-white dark:bg-slate-800 px-3 py-2 text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
          {success.url}
        </code>
        <button
          onClick={copy}
          className="rounded-lg bg-emerald-100 dark:bg-emerald-950 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
        >
          {copied ? "Copied!" : "Copy link"}
        </button>
      </div>
    </div>
  );
}

function InviteForm({
  state,
  setState,
  onSubmit,
  onCancel,
  busy,
}: {
  state: InviteFormState;
  setState: (s: InviteFormState) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const upd = <K extends keyof InviteFormState>(k: K, v: InviteFormState[K]) =>
    setState({ ...state, [k]: v });

  return (
    <form
      onSubmit={onSubmit}
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 md:grid-cols-3"
    >
      <h2 className="md:col-span-3 text-sm font-semibold">Invite an employee</h2>
      <p className="md:col-span-3 -mt-2 text-xs text-slate-500">
        We&apos;ll text them a link to set their own password and join your company.
      </p>

      <Field
        label="Phone *"
        value={state.phone}
        onChange={(v) => upd("phone", v)}
        type="tel"
        required
        hint="Required — invite link is sent via SMS. India 10-digit numbers auto-prefixed with +91."
      />
      <Field
        label="Full name"
        value={state.name}
        onChange={(v) => upd("name", v)}
      />
      <Field
        label="Email (optional)"
        value={state.email}
        onChange={(v) => upd("email", v)}
        type="email"
        hint="Optional — leave blank if the employee doesn't have one. They can add it later."
      />

      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Role *</span>
        <select
          value={state.role}
          onChange={(e) => upd("role", e.target.value as InviteFormState["role"])}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        >
          <option value="employee">Employee</option>
          <option value="manager">Manager</option>
          <option value="hr">HR</option>
          <option value="admin">Admin</option>
        </select>
      </label>

      <Field
        label="Employee code"
        value={state.employee_code}
        onChange={(v) => upd("employee_code", v)}
        hint="Auto-generated if blank"
      />

      <Field
        label="Date of joining"
        value={state.date_of_joining}
        onChange={(v) => upd("date_of_joining", v)}
        type="date"
      />

      <div className="md:col-span-3 flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Sending…" : "Send invitation"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditForm({
  state,
  setState,
  onSubmit,
  onCancel,
  busy,
}: {
  state: EditState;
  setState: (s: EditState) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const upd = <K extends keyof EditState>(k: K, v: EditState[K]) =>
    setState({ ...state, [k]: v });

  return (
    <form
      onSubmit={onSubmit}
      className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 md:grid-cols-3"
    >
      <h2 className="md:col-span-3 text-sm font-semibold">Edit employee #{state.id}</h2>
      <Field label="Full name" value={state.name} onChange={(v) => upd("name", v)} />
      <Field label="Email" value={state.email} onChange={(v) => upd("email", v)} type="email" />
      <Field label="Phone" value={state.phone} onChange={(v) => upd("phone", v)} />
      <Field
        label="Employee code"
        value={state.employee_code}
        onChange={(v) => upd("employee_code", v)}
        readonly
      />
      <Field
        label="Date of joining"
        value={state.date_of_joining}
        onChange={(v) => upd("date_of_joining", v)}
        type="date"
      />
      <Field
        label="Probation ends"
        value={state.probation_end_date}
        onChange={(v) => upd("probation_end_date", v)}
        type="date"
        hint="Leave empty if not on probation. 90 days from joining is typical."
      />
      <Field label="PAN" value={state.pan} onChange={(v) => upd("pan", v)} />

      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Status</span>
        <select
          value={state.status}
          onChange={(e) => upd("status", e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        >
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="resigned">Resigned</option>
          <option value="terminated">Terminated</option>
        </select>
      </label>

      <label className="block">
        <span className="text-xs text-slate-600 dark:text-slate-400">Shift</span>
        <select
          value={state.shift}
          onChange={(e) => upd("shift", e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
        >
          {/* Shift labels intentionally do NOT show cutoff times — per
              Divya, cutoffs are private team policy. Configure them in
              Company settings. */}
          <option value="morning">Morning (Kitchen AM)</option>
          <option value="evening">Evening (Kitchen PM)</option>
          <option value="tech">Tech</option>
          <option value="ops">Ops</option>
        </select>
      </label>

      <div className="md:col-span-3 flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required = false,
  readonly = false,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  readonly?: boolean;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs text-slate-600 dark:text-slate-400">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        readOnly={readonly}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none read-only:opacity-60"
      />
      {hint && <span className="mt-1 block text-[10px] text-slate-500">{hint}</span>}
    </label>
  );
}

/**
 * Small round avatar for the employee list. Shows the uploaded photo
 * when present; falls back to colored initials derived deterministically
 * from the name so two employees with similar names get distinguishable
 * dummy tiles instead of identical grey circles.
 */
function EmployeeAvatar({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt={name}
        className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-slate-200 dark:ring-slate-700"
      />
    );
  }
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Deterministic palette so the same person always gets the same
  // colour across reloads — looks intentional, not random.
  const palettes = [
    "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300",
    "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300",
    "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    "bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300",
    "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300",
    "bg-teal-100 dark:bg-teal-950 text-teal-700 dark:text-teal-300",
    "bg-fuchsia-100 dark:bg-fuchsia-950 text-fuchsia-700 dark:text-fuchsia-300",
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const palette = palettes[Math.abs(hash) % palettes.length];

  return (
    <div
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-1 ring-slate-200 dark:ring-slate-700 ${palette}`}
    >
      {initials || "?"}
    </div>
  );
}
