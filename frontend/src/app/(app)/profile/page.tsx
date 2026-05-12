"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PasswordInput } from "@/components/password-input";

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
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (me) {
      setName(me.user.name || "");
      setEmail(me.user.email || "");
      setPhone(me.user.phone || "");
    }
  }, [me]);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setInfo(null);

    setBusy(true);
    try {
      const body: Record<string, string> = {
        name: name.trim(),
        email: email.trim(),
        phone: normalizeIndianPhone(phone),
      };
      await api("/me", { method: "PATCH", body });
      await refresh();
      setInfo("Profile updated.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setInfo(null);

    if (pw1.length < 8) {
      setErr("Password must be at least 8 characters.");
      return;
    }
    if (pw1 !== pw2) {
      setErr("Passwords don't match.");
      return;
    }

    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { password: pw1 } });
      setPw1("");
      setPw2("");
      setInfo("Password changed.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not change password");
    } finally {
      setBusy(false);
    }
  }

  if (!me) return <div className="text-sm text-slate-500">Loading…</div>;

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">My profile</h1>
        <p className="mt-1 text-sm text-slate-600">
          Update your name, email, phone, and password.
        </p>
      </div>

      {info && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {info}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {err}
        </div>
      )}

      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
      >
        <h2 className="text-sm font-semibold">Personal details</h2>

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
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>

      <form
        onSubmit={savePassword}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
      >
        <h2 className="text-sm font-semibold">Change password</h2>

        <Field label="New password" value={pw1} onChange={setPw1} type="password" hint="At least 8 characters." />
        <Field label="Confirm new password" value={pw2} onChange={setPw2} type="password" />

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy || !pw1}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 text-xs text-slate-500">
        <div className="font-medium text-slate-400 mb-1">Account</div>
        Role:{" "}
        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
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
      <span className="text-xs font-medium text-slate-600">{label}{required && " *"}</span>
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
          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
        />
      )}
      {hint && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}
