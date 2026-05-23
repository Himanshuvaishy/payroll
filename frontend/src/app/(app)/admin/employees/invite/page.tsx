"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, type Department } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";

function normalizeIndianPhone(raw: string): string {
  const v = (raw || "").trim().replace(/[\s\-()]/g, "");
  if (!v) return v;
  if (v.startsWith("+")) return v;
  if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
  if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
  if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
  return v;
}

type State = {
  phone: string;
  name: string;
  role: "employee" | "manager" | "hr" | "admin";
  shift: "morning" | "evening";
  department_id: number | "";
  employee_code: string;
  date_of_joining: string;
  email: string;
};

const STEPS = ["Contact", "Name", "Role & team", "Code", "Joining", "Review"] as const;

function isValidEmail(s: string): boolean {
  if (!s) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
}

export default function InviteWizardPage() {
  const router = useRouter();
  const params = useSearchParams();
  // Optional ?team=ID query so the Teams page can deep-link to this
  // wizard with the dropdown pre-selected ("invite into THIS team").
  const preselectedTeam = (() => {
    const v = params.get("team");
    if (!v) return "" as const;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : ("" as const);
  })();

  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [teams, setTeams] = useState<Department[]>([]);
  const [s, setS] = useState<State>({
    phone: "",
    name: "",
    role: "employee",
    shift: "morning",
    department_id: preselectedTeam,
    employee_code: "",
    date_of_joining: new Date().toISOString().slice(0, 10),
    email: "",
  });

  // Inline-create-team state — admin can spin up a new team without
  // leaving the wizard. New team is auto-selected on success.
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  // Pull the team list once so the dropdown on step 2 is populated.
  useEffect(() => {
    void api<{ data: Department[] }>("/departments")
      .then((r) => setTeams(r.data))
      .catch(() => setTeams([]));
  }, []);

  async function createTeamInline() {
    const name = newTeamName.trim();
    if (!name) {
      setCreateErr("Team name is required.");
      return;
    }
    setCreatingBusy(true);
    setCreateErr(null);
    try {
      const r = await api<{ data: Department }>("/departments", {
        method: "POST",
        body: { name },
      });
      // Refresh the list + auto-select the new team in the dropdown.
      const list = await api<{ data: Department[] }>("/departments");
      setTeams(list.data);
      setS((prev) => ({ ...prev, department_id: r.data.id }));
      setNewTeamName("");
      setCreatingTeam(false);
    } catch (e) {
      setCreateErr(e instanceof Error ? e.message : "Could not create team");
    } finally {
      setCreatingBusy(false);
    }
  }

  function next() {
    setErr(null);
    if (step === 0) {
      const rawPhone = s.phone.trim();
      const rawEmail = s.email.trim();

      if (!rawPhone && !rawEmail) {
        setErr("Enter at least a phone OR an email — we send the invite link via SMS or email.");
        return;
      }

      let normalizedPhone = "";
      if (rawPhone) {
        normalizedPhone = normalizeIndianPhone(rawPhone);
        if (!/^\+\d{10,15}$/.test(normalizedPhone)) {
          setErr("Phone looks invalid. Use 10 digits for Indian numbers (we add +91) or full international format.");
          return;
        }
      }

      if (rawEmail && !isValidEmail(rawEmail)) {
        setErr("Email looks invalid. Use something like name@company.com.");
        return;
      }

      setS({ ...s, phone: normalizedPhone, email: rawEmail.toLowerCase() });
    }
    if (step === 1 && s.name.trim().length < 2) {
      setErr("Please enter the employee's full name.");
      return;
    }
    setStep(Math.min(step + 1, STEPS.length - 1));
  }

  function back() {
    setErr(null);
    setStep(Math.max(0, step - 1));
  }

  async function send() {
    setBusy(true);
    setErr(null);
    try {
      await api("/invitations", {
        method: "POST",
        body: {
          phone: s.phone.trim() || null,
          email: s.email.trim() || null,
          name: s.name.trim(),
          role: s.role,
          shift: s.shift,
          department_id: s.department_id || null,
          employee_code: s.employee_code.trim() || null,
          date_of_joining: s.date_of_joining || null,
        },
      });
      router.push("/admin/employees?invited=1");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send invite");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-xl">
      <div className="flex items-center justify-between">
        <Link
          href="/admin/employees"
          className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to employees
        </Link>
        <span className="text-xs text-slate-500">
          Step {step + 1} of {STEPS.length}
        </span>
      </div>

      <PageHeader
        title="Invite an employee"
        subtitle="Send a passwordless join link via SMS so they can set up their own account."
      />

      {/* Progress dots */}
      <div className="flex gap-1.5">
        {STEPS.map((label, i) => (
          <div key={label} className="flex-1">
            <div
              className={`h-1.5 rounded-full transition-colors ${
                i < step
                  ? "bg-indigo-500"
                  : i === step
                    ? "bg-indigo-400"
                    : "bg-slate-200 dark:bg-slate-700"
              }`}
            />
            <div
              className={`mt-1 text-[10px] ${
                i === step ? "text-indigo-700 dark:text-indigo-300 font-medium" : "text-slate-500"
              }`}
            >
              {label}
            </div>
          </div>
        ))}
      </div>

      {/* Summary chips of completed steps */}
      {step > 0 && (
        <div className="flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-400">
          {step > 0 && s.phone && <Chip label={`📱 ${s.phone}`} />}
          {step > 0 && s.email && <Chip label={`✉️ ${s.email}`} />}
          {step > 1 && <Chip label={`👤 ${s.name}`} />}
          {step > 2 && <Chip label={`${s.role} · ${s.shift}`} />}
          {step > 3 && <Chip label={`#${s.employee_code || "auto"}`} />}
          {step > 4 && <Chip label={`📅 ${formatIndianDate(s.date_of_joining)}`} />}
        </div>
      )}

      {/* Step body */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 sm:p-6">
        {step === 0 && (
          <StepBlock
            title="How should we reach them?"
            desc="Enter a phone number, an email, or both. The invite link will be sent via SMS, email, or both — whichever you provide. At least one is required."
          >
            <label className="block">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Phone</span>
              <input
                autoFocus
                type="tel"
                value={s.phone}
                onChange={(e) => setS({ ...s, phone: e.target.value })}
                placeholder="98XXXXXXXX  or  +91 98XXXXXXXX"
                className={`mt-1 ${inputCls}`}
              />
              <span className="mt-1 block text-[11px] text-slate-500">
                Indian 10-digit numbers auto-prefix with +91.
              </span>
            </label>

            <div className="my-4 flex items-center gap-3 text-[10px] uppercase tracking-wider text-slate-400 dark:text-slate-500">
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
              and / or
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Email</span>
              <input
                type="email"
                value={s.email}
                onChange={(e) => setS({ ...s, email: e.target.value })}
                placeholder="name@company.com"
                className={`mt-1 ${inputCls}`}
              />
              <span className="mt-1 block text-[11px] text-slate-500">
                Useful for payslip delivery and password recovery later.
              </span>
            </label>
          </StepBlock>
        )}

        {step === 1 && (
          <StepBlock
            title="What's their full name?"
            desc="Used in the SMS, on their profile, and on payslips."
          >
            <input
              autoFocus
              value={s.name}
              onChange={(e) => setS({ ...s, name: e.target.value })}
              placeholder="e.g. Priya Sharma"
              className={inputCls}
            />
          </StepBlock>
        )}

        {step === 2 && (
          <StepBlock
            title="Role, team and shift"
            desc="You can change all of this later from the employee detail page."
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SelectField
                label="Role"
                value={s.role}
                onChange={(v) => setS({ ...s, role: v as State["role"] })}
                options={[
                  ["employee", "Employee"],
                  ["manager", "Manager"],
                  ["hr", "HR"],
                  ["admin", "Admin"],
                ]}
              />
              <SelectField
                label="Shift"
                value={s.shift}
                onChange={(v) => setS({ ...s, shift: v as State["shift"] })}
                options={[
                  ["morning", "Morning (7 AM – 4 PM)"],
                  ["evening", "Evening (2 PM – 11 PM)"],
                ]}
              />
            </div>
            <div className="mt-3 space-y-2">
              <label className="block">
                <span className="text-xs text-slate-600 dark:text-slate-400">Team (optional)</span>
                <select
                  value={s.department_id === "" ? "" : String(s.department_id)}
                  onChange={(e) =>
                    setS({
                      ...s,
                      department_id: e.target.value ? Number(e.target.value) : "",
                    })
                  }
                  className={inputCls + " mt-1"}
                >
                  <option value="">— No team —</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.active_member_count != null
                        ? ` · ${t.active_member_count} member(s)`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>

              {/* Inline team create — admin can spin up a new team
                  without leaving the wizard. New team is auto-selected. */}
              {!creatingTeam ? (
                <button
                  type="button"
                  onClick={() => {
                    setCreatingTeam(true);
                    setCreateErr(null);
                  }}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700"
                >
                  + Create new team
                </button>
              ) : (
                <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/30 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    New team
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      autoFocus
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void createTeamInline();
                        }
                      }}
                      placeholder="e.g. Front desk"
                      className="flex-1 min-w-[180px] rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={creatingBusy || !newTeamName.trim()}
                      onClick={() => void createTeamInline()}
                      className="rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
                    >
                      {creatingBusy ? "Saving…" : "Create"}
                    </button>
                    <button
                      type="button"
                      disabled={creatingBusy}
                      onClick={() => {
                        setCreatingTeam(false);
                        setNewTeamName("");
                        setCreateErr(null);
                      }}
                      className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                  {createErr && (
                    <div className="mt-2 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300">
                      {createErr}
                    </div>
                  )}
                </div>
              )}

              {teams.length === 0 && !creatingTeam && (
                <p className="text-[11px] text-slate-500">
                  No teams set up yet — create one above, or{" "}
                  <Link
                    href="/admin/teams"
                    className="text-indigo-600 dark:text-indigo-400 underline hover:text-indigo-700"
                  >
                    open the Teams page →
                  </Link>
                </p>
              )}
            </div>
          </StepBlock>
        )}

        {step === 3 && (
          <StepBlock
            title="Employee code"
            desc="Internal ID for payslips and reports. Leave blank to auto-generate (e.g. TSH-16)."
          >
            <input
              autoFocus
              value={s.employee_code}
              onChange={(e) => setS({ ...s, employee_code: e.target.value })}
              placeholder="Auto-generated if blank"
              className={inputCls}
            />
          </StepBlock>
        )}

        {step === 4 && (
          <StepBlock
            title="When did they join?"
            desc="Their attendance calendar starts from this date."
          >
            <input
              autoFocus
              type="date"
              value={s.date_of_joining}
              onChange={(e) => setS({ ...s, date_of_joining: e.target.value })}
              className={inputCls}
            />
          </StepBlock>
        )}

        {step === 5 && (
          <StepBlock
            title="Review and send"
            desc="Double-check the details. Invitation link expires in 7 days."
          >
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-4">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Summary
              </div>
              <ReviewRow label="Name" value={s.name} />
              <ReviewRow label="Phone" value={s.phone || "—"} />
              <ReviewRow label="Email" value={s.email || "—"} />
              <ReviewRow label="Role" value={`${s.role} · ${s.shift}`} />
              <ReviewRow
                label="Team"
                value={
                  s.department_id === ""
                    ? "—"
                    : teams.find((t) => t.id === s.department_id)?.name || `#${s.department_id}`
                }
              />
              <ReviewRow label="Code" value={s.employee_code || "auto"} />
              <ReviewRow label="Joining" value={formatIndianDate(s.date_of_joining)} />
            </div>

            <div className="mt-4 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-[11px] text-indigo-700 dark:text-indigo-300">
              {s.phone && s.email && "Invite will be sent via both SMS and email."}
              {s.phone && !s.email && "Invite will be sent via SMS."}
              {!s.phone && s.email && "Invite will be sent via email."}
            </div>
          </StepBlock>
        )}

        {err && (
          <div className="mt-4 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}

        <div className="mt-6 flex gap-3">
          {step > 0 && (
            <button
              type="button"
              onClick={back}
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              ← Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={next}
              className="flex-1 rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-400"
            >
              Next →
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={busy}
              className="flex-1 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-400 disabled:opacity-60"
            >
              {busy ? "Sending…" : "✓ Send invitation"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-3 text-base text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200";

function StepBlock({
  title,
  desc,
  children,
}: {
  title: string;
  desc: string;
  children: ReactNode;
}) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{desc}</p>
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Chip({ label }: { label: string }) {
  return (
    <span className="rounded-full bg-slate-100 dark:bg-slate-700 border border-slate-200 dark:border-slate-700 px-2.5 py-0.5">
      {label}
    </span>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-900 dark:text-slate-100 font-medium text-right">{value}</span>
    </div>
  );
}
