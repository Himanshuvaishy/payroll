"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Mail,
  Phone,
  User,
} from "lucide-react";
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

type Shift = {
  id: number;
  code: string;
  name: string;
  start_time?: string | null;
  end_time?: string | null;
  active: boolean;
};

type State = {
  phone: string;
  name: string;
  role: "employee" | "manager" | "hr" | "admin";
  // Free-form shift code — the dropdown lists all shifts fetched from
  // /shifts, plus an inline "Custom…" path that creates a new shift on
  // the fly. Previously this was hardcoded to "morning" | "evening"
  // which meant inviting a tech (9 AM – 6 PM) employee was impossible
  // from this wizard (Shashank repro 2026-06-02). Now `shift` is the
  // code of whatever the admin picks.
  shift: string;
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
  const [shifts, setShifts] = useState<Shift[]>([]);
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

  // Inline-create-shift state — same pattern as team: admin can define
  // a custom shift right here (e.g. "Late night 6 PM – 2 AM") without
  // bouncing to /admin/shifts first. New shift is auto-selected on
  // success. Backend creates it via POST /shifts, then it appears for
  // every future invite too.
  const [creatingShift, setCreatingShift] = useState(false);
  const [newShiftName, setNewShiftName] = useState("");
  const [newShiftStart, setNewShiftStart] = useState("09:00");
  const [newShiftEnd, setNewShiftEnd] = useState("18:00");
  const [creatingShiftBusy, setCreatingShiftBusy] = useState(false);
  const [createShiftErr, setCreateShiftErr] = useState<string | null>(null);

  // Pull the team + shift lists once so the dropdowns on step 2 are
  // populated. /shifts returns only active rows; deactivated shifts
  // are intentionally excluded so we don't offer historical codes to
  // new hires.
  useEffect(() => {
    void api<{ data: Department[] }>("/departments")
      .then((r) => setTeams(r.data))
      .catch(() => setTeams([]));
    void api<{ data: Shift[] }>("/shifts")
      .then((r) => setShifts(r.data.filter((sh) => sh.active !== false)))
      .catch(() => setShifts([]));
  }, []);

  async function createShiftInline() {
    const name = newShiftName.trim();
    if (!name) {
      setCreateShiftErr("Shift name is required.");
      return;
    }
    if (!newShiftStart || !newShiftEnd) {
      setCreateShiftErr("Start and end times are required.");
      return;
    }
    setCreatingShiftBusy(true);
    setCreateShiftErr(null);
    try {
      // Backend auto-generates a code from the name if not provided.
      // We pass the human label as `name`; the new shift comes back
      // with a slug `code` we can store on the employee row.
      const res = await api<{ data: Shift }>("/shifts", {
        method: "POST",
        body: {
          name,
          start_time: newShiftStart,
          end_time: newShiftEnd,
        },
      });
      const created = res.data;
      setShifts((prev) => [...prev, created]);
      setS((prev) => ({ ...prev, shift: created.code }));
      setCreatingShift(false);
      setNewShiftName("");
    } catch (e) {
      setCreateShiftErr(e instanceof Error ? e.message : "Could not create shift.");
    } finally {
      setCreatingShiftBusy(false);
    }
  }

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
    <div className="space-y-4 max-w-xl">
      <div className="flex items-center justify-between">
        <Link
          href="/admin/employees"
          className="inline-flex items-center gap-1 text-[13px] text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back to employees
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
                  ? "bg-indigo-600"
                  : i === step
                    ? "bg-indigo-400"
                    : "bg-slate-200 dark:bg-slate-800"
              }`}
            />
            <div
              className={`mt-1 text-xs ${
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
        <div className="flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-400">
          {step > 0 && s.phone && <Chip Icon={Phone}>{s.phone}</Chip>}
          {step > 0 && s.email && <Chip Icon={Mail}>{s.email}</Chip>}
          {step > 1 && <Chip Icon={User}>{s.name}</Chip>}
          {step > 2 && <Chip>{s.role} · {s.shift}</Chip>}
          {step > 3 && <Chip>#{s.employee_code || "auto"}</Chip>}
          {step > 4 && <Chip Icon={Calendar}>{formatIndianDate(s.date_of_joining)}</Chip>}
        </div>
      )}

      {/* Step body */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        {step === 0 && (
          <StepBlock
            title="How should we reach them?"
            desc="Enter a phone number, an email, or both. The invite link will be sent via SMS, email, or both — whichever you provide. At least one is required."
          >
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Phone</span>
              <input
                autoFocus
                type="tel"
                value={s.phone}
                onChange={(e) => setS({ ...s, phone: e.target.value })}
                placeholder="98XXXXXXXX  or  +91 98XXXXXXXX"
                className={`mt-1 ${inputCls}`}
              />
              <span className="mt-1 block text-xs text-slate-500">
                Indian 10-digit numbers auto-prefix with +91.
              </span>
            </label>

            <div className="my-4 flex items-center gap-3 text-xs uppercase tracking-wide text-slate-400">
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
              and / or
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-500">Email</span>
              <input
                type="email"
                value={s.email}
                onChange={(e) => setS({ ...s, email: e.target.value })}
                placeholder="name@company.com"
                className={`mt-1 ${inputCls}`}
              />
              <span className="mt-1 block text-xs text-slate-500">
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
              <div>
                <label className="block">
                  <span className="text-xs font-medium text-slate-500">Shift</span>
                  <select
                    value={s.shift}
                    onChange={(e) => {
                      // "__custom__" is a sentinel — never sent to the
                      // backend, just toggles the inline create form
                      // below. Picking any real shift code dismisses
                      // the form if it was open.
                      const v = e.target.value;
                      if (v === "__custom__") {
                        setCreatingShift(true);
                      } else {
                        setS({ ...s, shift: v });
                        setCreatingShift(false);
                      }
                    }}
                    className={inputCls + " mt-1"}
                  >
                    {shifts.length === 0 && (
                      <>
                        {/* Sensible defaults while /shifts is still
                            loading or returns empty. Matches the legacy
                            hardcoded list so first-load isn't blank. */}
                        <option value="morning">Morning (7 AM – 4 PM)</option>
                        <option value="evening">Evening (2 PM – 11 PM)</option>
                      </>
                    )}
                    {shifts.map((sh) => {
                      const range =
                        sh.start_time && sh.end_time
                          ? ` (${fmtShiftTime(sh.start_time)} – ${fmtShiftTime(sh.end_time)})`
                          : "";
                      return (
                        <option key={sh.code} value={sh.code}>
                          {sh.name}
                          {range}
                        </option>
                      );
                    })}
                    <option value="__custom__">+ Custom range…</option>
                  </select>
                </label>

                {creatingShift && (
                  <div className="mt-2 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/30 p-3 space-y-2">
                    <div className="text-xs uppercase tracking-wide text-indigo-700 dark:text-indigo-300 font-semibold">
                      New custom shift
                    </div>
                    <input
                      type="text"
                      value={newShiftName}
                      onChange={(e) => setNewShiftName(e.target.value)}
                      placeholder="Name (e.g. Late night)"
                      className={inputCls}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-xs text-slate-500">
                          Start
                        </span>
                        <input
                          type="time"
                          value={newShiftStart}
                          onChange={(e) => setNewShiftStart(e.target.value)}
                          className={inputCls + " mt-0.5"}
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs text-slate-500">
                          End
                        </span>
                        <input
                          type="time"
                          value={newShiftEnd}
                          onChange={(e) => setNewShiftEnd(e.target.value)}
                          className={inputCls + " mt-0.5"}
                        />
                      </label>
                    </div>
                    {createShiftErr && (
                      <div className="text-xs text-rose-600 dark:text-rose-300">
                        {createShiftErr}
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled={creatingShiftBusy}
                        onClick={() => void createShiftInline()}
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                      >
                        {creatingShiftBusy ? "Saving…" : "Save shift"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingShift(false);
                          setCreateShiftErr(null);
                          // Snap selection back to a real value so the
                          // dropdown doesn't stay stuck on __custom__.
                          if (s.shift === "__custom__") {
                            setS({ ...s, shift: shifts[0]?.code || "morning" });
                          }
                        }}
                        className="text-xs text-slate-500 hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Team (optional)</span>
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
                  <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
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
                      className="flex-1 min-w-[180px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={creatingBusy || !newTeamName.trim()}
                      onClick={() => void createTeamInline()}
                      className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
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
                      className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                  {createErr && (
                    <div className="mt-2 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2 py-1 text-xs text-rose-700 dark:text-rose-300">
                      {createErr}
                    </div>
                  )}
                </div>
              )}

              {teams.length === 0 && !creatingTeam && (
                <p className="text-xs text-slate-500">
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
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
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

            <div className="mt-4 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-xs text-indigo-700 dark:text-indigo-300">
              {s.phone && s.email && "Invite will be sent via both SMS and email."}
              {s.phone && !s.email && "Invite will be sent via SMS."}
              {!s.phone && s.email && "Invite will be sent via email."}
            </div>
          </StepBlock>
        )}

        {err && (
          <div className="mt-4 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}

        <div className="mt-6 flex gap-2">
          {step > 0 && (
            <button
              type="button"
              onClick={back}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} /> Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={next}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
            >
              Next <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={busy}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              <Check className="h-4 w-4" strokeWidth={2} />
              {busy ? "Sending…" : "Send invitation"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";

// "09:15" / "15:00" → "9:15 AM" / "3 PM". Keeps the dropdown label
// short on small screens. Anything we can't parse is passed through
// so future formats (24h, ISO datetimes) don't blow up the render.
function fmtShiftTime(t: string | null | undefined): string {
  if (!t) return "";
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const min = m[2];
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return min === "00" ? `${h12} ${ampm}` : `${h12}:${min} ${ampm}`;
}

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
      <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
      <p className="mt-1 text-[13px] text-slate-500">{desc}</p>
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Chip({
  Icon,
  children,
}: {
  Icon?: LucideIconType;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-2 py-0.5 text-xs font-medium text-slate-700 dark:text-slate-200">
      {Icon && <Icon className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />}
      {children}
    </span>
  );
}

type LucideIconType = React.ComponentType<{ className?: string; strokeWidth?: number }>;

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
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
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
    <div className="flex justify-between gap-3 py-1 text-[13px]">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-900 dark:text-slate-100 font-medium text-right">{value}</span>
    </div>
  );
}
