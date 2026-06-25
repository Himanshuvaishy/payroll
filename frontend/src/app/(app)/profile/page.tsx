"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, type Employee } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PasswordInput } from "@/components/password-input";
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

export default function ProfilePage() {
  const { me, refresh } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  // Per-form toast state. Previously a single (info, err) pair was
  // rendered as a banner above BOTH forms, so feedback for a password
  // change appeared far away from the password form. Splitting it so
  // each toast sits next to the form it belongs to.
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const [profileInfo, setProfileInfo] = useState<string | null>(null);
  const [passwordErr, setPasswordErr] = useState<string | null>(null);
  const [passwordInfo, setPasswordInfo] = useState<string | null>(null);
  // Employee record for the logged-in user — fetched from
  // /employees/me. Provides the read-only Emergency contact + Probation
  // status cards below the editable personal-details form. Owners
  // (no employee row) get null here and skip those cards.
  const [myEmployee, setMyEmployee] = useState<Employee | null>(null);

  useEffect(() => {
    if (me) {
      setName(me.user.name || "");
      setEmail(me.user.email || "");
      setPhone(me.user.phone || "");
    }
  }, [me]);

  useEffect(() => {
    void api<{ data: Employee | null }>("/employees/me")
      .then((r) => setMyEmployee(r.data))
      .catch(() => setMyEmployee(null));
  }, []);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setProfileErr(null);
    setProfileInfo(null);

    setBusy(true);
    try {
      const body: Record<string, string> = {
        name: name.trim(),
        email: email.trim(),
        phone: normalizeIndianPhone(phone),
      };
      await api("/me", { method: "PATCH", body });
      await refresh();
      setProfileInfo("Profile updated.");
    } catch (e) {
      setProfileErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setPasswordErr(null);
    setPasswordInfo(null);

    if (pw1.length < 8) {
      setPasswordErr("Password must be at least 8 characters.");
      return;
    }
    if (pw1 !== pw2) {
      setPasswordErr("Passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { password: pw1 } });
      setPw1("");
      setPw2("");
      setPasswordInfo("Password changed.");
    } catch (e) {
      setPasswordErr(e instanceof Error ? e.message : "Could not change password");
    } finally {
      setBusy(false);
    }
  }

  if (!me) return <div className="text-sm text-slate-500">Loading…</div>;

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="My profile"
        subtitle="Update your name, email, phone, and password."
      />

      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
      >
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Personal details</h2>

        <Field label="Full name" value={name} onChange={setName} required />
        <Field label="Email" value={email} onChange={setEmail} type="email" hint="Used for password sign-in." />
        <Field
          label="Phone"
          value={phone}
          onChange={setPhone}
          type="tel"
          hint="Used for SMS / OTP sign-in. Indian 10-digit numbers auto-prefixed with +91."
        />

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>

        {/* Inline feedback under the Save button for this form. */}
        {profileInfo && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
            {profileInfo}
          </div>
        )}
        {profileErr && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
            {profileErr}
          </div>
        )}
      </form>

      <form
        onSubmit={savePassword}
        className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
      >
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Change password</h2>

        <Field label="New password" value={pw1} onChange={setPw1} type="password" hint="At least 8 characters." />
        <Field label="Confirm new password" value={pw2} onChange={setPw2} type="password" />

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy || !pw1}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Change password"}
          </button>
        </div>

        {/* Inline feedback under the password Save button. */}
        {passwordInfo && (
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
            {passwordInfo}
          </div>
        )}
        {passwordErr && (
          <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
            {passwordErr}
          </div>
        )}
      </form>

      {/* HR-side info — read-only here so employees can verify what
          admin has on file. Editing stays on the admin side (Divya
          updates from /admin/employees/:id). If you spot a wrong
          number, message HR — there's no self-edit path yet. */}
      {myEmployee && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Emergency contact</h2>
          {myEmployee.emergency_contact_name ||
          myEmployee.emergency_contact_phone ? (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-500">
                  Name
                </dt>
                <dd className="mt-1 text-slate-900 dark:text-slate-100">
                  {myEmployee.emergency_contact_name || (
                    <span className="text-slate-400 dark:text-slate-500">—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-500">
                  Phone
                </dt>
                <dd className="mt-1 text-slate-900 dark:text-slate-100">
                  {myEmployee.emergency_contact_phone || (
                    <span className="text-slate-400 dark:text-slate-500">—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-slate-500">
                  Relation
                </dt>
                <dd className="mt-1 text-slate-900 dark:text-slate-100">
                  {myEmployee.emergency_contact_relation || (
                    <span className="text-slate-400 dark:text-slate-500">—</span>
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Not set yet. Please ask HR to add your next-of-kin contact so
              we can reach someone in case of an emergency.
            </p>
          )}
        </div>
      )}

      {myEmployee?.probation_end_date && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-[13px]">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Probation status</h2>
          {(() => {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const end = new Date(myEmployee.probation_end_date);
            end.setHours(0, 0, 0, 0);
            const days = Math.round(
              (end.getTime() - today.getTime()) / 86_400_000,
            );
            if (days < 0) {
              return (
                <p className="text-slate-700 dark:text-slate-300">
                  Probation period ended on{" "}
                  <b>{formatIndianDate(myEmployee.probation_end_date)}</b>.
                  Confirmation pending from HR.
                </p>
              );
            }
            if (days === 0) {
              return (
                <p className="text-slate-700 dark:text-slate-300">
                  Probation ends <b>today</b>. HR will confirm shortly.
                </p>
              );
            }
            return (
              <p className="text-slate-700 dark:text-slate-300">
                Probation ends on{" "}
                <b>{formatIndianDate(myEmployee.probation_end_date)}</b> —{" "}
                <b>{days} day{days === 1 ? "" : "s"}</b> remaining.
              </p>
            );
          })()}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-500">
        <div className="font-semibold uppercase tracking-wide text-slate-500 mb-1">Account</div>
        Role:{" "}
        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {me.role}
        </span>
        {me.company?.name && (
          <>
            <br />
            Company: {me.company.name}
          </>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}{required && " *"}</span>
      {type === "password" ? (
        <div className="mt-1">
          <PasswordInput
            required={required}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      ) : (
        <input
          type={type}
          required={required}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        />
      )}
      {hint && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}
