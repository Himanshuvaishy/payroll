"use client";

// Manual employee creation — the no-invite path for staff who don't
// own a phone (they mark attendance on the shared kitchen kiosk).
// Phone/email are optional; with neither, the account is display-only
// (can't log in) but fully present in payroll: kiosk roster, salary,
// attendance, PDFs. Fill the phone in later from the employee's
// profile if they get one. Himanshu 2026-06-11.

import { FormEvent, useState } from "react";
import { api, ApiError } from "@/lib/api";

export function AddManualForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [team, setTeam] = useState("Kitchen");
  const [designation, setDesignation] = useState("");
  const [shift, setShift] = useState("morning");
  const [code, setCode] = useState("");
  const [doj, setDoj] = useState(() => new Date().toISOString().slice(0, 10));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) return setErr("Name is required.");
    if (phone.trim() && !/^(\+?91)?[6-9]\d{9}$/.test(phone.replace(/[\s-]/g, ""))) {
      return setErr("Phone must be a valid 10-digit mobile (or leave it blank).");
    }

    setSaving(true);
    try {
      await api("/employees", {
        method: "POST",
        body: {
          name: name.trim(),
          phone: phone.trim() || null,
          email: email.trim() || null,
          department_name: team.trim() || null,
          designation_title: designation.trim() || null,
          shift,
          employee_code: code.trim() || null,
          date_of_joining: doj || null,
        },
      });
      onCreated();
    } catch (e2) {
      const msg =
        e2 instanceof ApiError
          ? e2.message
          : e2 instanceof Error
            ? e2.message
            : "Could not create employee";
      setErr(msg);
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none";
  const labelCls = "text-[11px] font-semibold text-slate-700 dark:text-slate-300";

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Add employee manually
          </h2>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            For staff without their own phone — no invite link needed. They&apos;ll
            appear on the kitchen kiosk for attendance right away.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
        >
          Cancel
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block">
          <span className={labelCls}>
            Full name <span className="text-rose-500">*</span>
          </span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="e.g. Sunil Kumar"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className={labelCls}>
            Phone <span className="font-normal text-slate-400">(optional)</span>
          </span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="leave blank if no phone"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className={labelCls}>
            Email <span className="font-normal text-slate-400">(optional)</span>
          </span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="optional"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className={labelCls}>Team</span>
          <select value={team} onChange={(e) => setTeam(e.target.value)} className={inputCls}>
            <option value="Kitchen">Kitchen</option>
            <option value="Tech">Tech</option>
            <option value="Ops">Ops</option>
            <option value="HR">HR</option>
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>Designation</span>
          <input
            value={designation}
            onChange={(e) => setDesignation(e.target.value)}
            placeholder="e.g. Commis Chef"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className={labelCls}>Shift</span>
          <select value={shift} onChange={(e) => setShift(e.target.value)} className={inputCls}>
            <option value="morning">Morning</option>
            <option value="evening">Evening</option>
          </select>
        </label>
        <label className="block">
          <span className={labelCls}>
            Employee code <span className="font-normal text-slate-400">(optional)</span>
          </span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="auto if blank"
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className={labelCls}>Date of joining</span>
          <input type="date" value={doj} onChange={(e) => setDoj(e.target.value)} className={inputCls} />
        </label>
      </div>

      {err && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
        >
          {saving ? "Creating…" : "Create employee"}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
