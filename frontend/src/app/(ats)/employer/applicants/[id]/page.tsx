"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Applicant = {
  id: string;
  status: string;
  cover_letter?: string;
  notes?: string;
  joined_at?: string | null;
  payroll_employee_id?: number | null;
  payroll_employee_code?: string | null;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
  inserted_at?: string;
};

const ONBOARDABLE = ["accepted", "offered", "hired"];

export default function ApplicantDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [applicant, setApplicant] = useState<Applicant | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const r = await api<{ data: Applicant }>(
        `/ats/employer/applicants/${params.id}`
      );
      setApplicant(r.data);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string } };
      setError(err?.body?.error || "Could not load applicant");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  if (loading && !applicant) return <div className="text-sm text-slate-500">Loading…</div>;
  if (error || !applicant) {
    return (
      <div className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800">
        {error || "Not found"}.{" "}
        <Link href="/ats/employer/applicants" className="underline">
          Back to list
        </Link>
      </div>
    );
  }

  const a = applicant;
  const canOnboard = ONBOARDABLE.includes(a.status);
  const alreadyJoined = a.status === "joined";

  return (
    <div className="space-y-5">
      <Link
        href="/ats/employer/applicants"
        className="text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
      >
        ← All applicants
      </Link>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              {a.candidate?.name || "—"}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {a.candidate?.phone} · {a.candidate?.email || "no email"}
            </p>
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">
              Applied for <strong>{a.job?.title || "—"}</strong>
              {a.inserted_at && ` on ${new Date(a.inserted_at).toLocaleDateString()}`}
            </p>
          </div>
          <span
            className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${
              alreadyJoined
                ? "bg-emerald-600 text-white"
                : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
            }`}
          >
            {alreadyJoined ? `✓ Joined · ${a.payroll_employee_code || ""}` : a.status}
          </span>
        </div>

        {a.cover_letter && (
          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Cover letter
            </div>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {a.cover_letter}
            </p>
          </div>
        )}

        {a.notes && (
          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Notes
            </div>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {a.notes}
            </p>
          </div>
        )}
      </div>

      {/* The Mark-as-Joined banner — only when status is onboard-able */}
      {canOnboard && (
        <div className="rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/20 p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <div className="text-sm font-bold text-indigo-900 dark:text-indigo-200">
                📥 Ready to onboard
              </div>
              <p className="mt-1 text-xs text-indigo-800 dark:text-indigo-300">
                When {a.candidate?.name?.split(" ")[0] || "the candidate"} shows
                up for day 1, click below to create their employee record in
                payroll — they'll get an OTP login link via WhatsApp.
              </p>
            </div>
            <button
              onClick={() => setShowDialog(true)}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-bold shadow-sm transition"
            >
              ✅ Mark as Joined → Payroll
            </button>
          </div>
        </div>
      )}

      {alreadyJoined && a.payroll_employee_id && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-900/20 p-5">
          <div className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
            ✓ Onboarded as {a.payroll_employee_code}
            {a.joined_at && ` on ${new Date(a.joined_at).toLocaleDateString()}`}
          </div>
          <Link
            href={`/admin/employees/${a.payroll_employee_id}`}
            className="mt-2 inline-block text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            View employee profile →
          </Link>
        </div>
      )}

      {showDialog && (
        <OnboardDialog
          applicant={a}
          onClose={() => setShowDialog(false)}
          onSuccess={async (employeeId, employeeCode) => {
            setShowDialog(false);
            // Refresh data + alert
            await reload();
            const goToPayroll = window.confirm(
              `Onboarded as ${employeeCode}. Open their payroll profile now?`
            );
            if (goToPayroll) {
              router.push(`/admin/employees/${employeeId}`);
            }
          }}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────
// OnboardDialog
// ──────────────────────────────────────────────────────────────────────

function OnboardDialog({
  applicant,
  onClose,
  onSuccess,
}: {
  applicant: Applicant;
  onClose: () => void;
  onSuccess: (employeeId: number, employeeCode: string) => void;
}) {
  const [team, setTeam] = useState("kitchen");
  const [shift, setShift] = useState("morning");
  const [salary, setSalary] = useState("");
  const [doj, setDoj] = useState(() => new Date().toISOString().slice(0, 10));
  const [position, setPosition] = useState(applicant.job?.title || "");
  const [empCode, setEmpCode] = useState("…");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api<{ data: { employee_code: string } }>(
      "/ats/employer/applicants/preview-employee-code"
    )
      .then((r) => setEmpCode(r.data.employee_code))
      .catch(() => setEmpCode("TSH-???"));
  }, []);

  // Default shift follows team — saves a click.
  useEffect(() => {
    if (team === "kitchen") setShift("morning");
    else if (team === "tech") setShift("tech");
    else if (team === "hr" || team === "ops") setShift("ops");
  }, [team]);

  async function submit() {
    setSubmitting(true);
    setErr(null);
    try {
      const r = await api<{
        ok: boolean;
        employee: { id: number; employee_code: string };
      }>(`/ats/employer/applicants/${applicant.id}/onboard`, {
        method: "POST",
        body: {
          team,
          shift,
          date_of_joining: doj,
          position,
          salary: salary || null,
          employee_code: empCode,
          send_welcome_sms: true,
          company_id: 1,
        },
      });
      onSuccess(r.employee.id, r.employee.employee_code);
    } catch (e: unknown) {
      const error = e as { body?: { error?: string; hint?: string } };
      setErr(
        error?.body?.hint || error?.body?.error || "Onboard failed — try again"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Onboard {applicant.candidate?.name?.split(" ")[0]} to payroll
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Creates their employee record + WhatsApp's a login link.
          </p>
        </div>

        <div className="px-5 py-4 space-y-4">
          <Field label="Name" value={applicant.candidate?.name || "—"} readOnly />
          <Field label="Phone" value={applicant.candidate?.phone || "—"} readOnly />

          <div className="grid grid-cols-2 gap-3">
            <Field label="Employee code" value={empCode} readOnly />
            <FieldDate label="Joining date" value={doj} onChange={setDoj} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FieldSelect
              label="Team"
              value={team}
              onChange={setTeam}
              options={[
                { value: "kitchen", label: "Kitchen" },
                { value: "tech", label: "Tech" },
                { value: "hr", label: "HR / Ops" },
              ]}
            />
            <FieldSelect
              label="Shift"
              value={shift}
              onChange={setShift}
              options={[
                { value: "morning", label: "Morning" },
                { value: "evening", label: "Evening" },
                { value: "tech", label: "Tech (9-6)" },
                { value: "ops", label: "Ops (9-6)" },
              ]}
            />
          </div>

          <Field
            label="Position"
            value={position}
            onChange={setPosition}
            placeholder="e.g. Commis Chef"
          />

          <Field
            label="Salary (₹ / month)"
            value={salary}
            onChange={setSalary}
            placeholder="35000"
            type="number"
          />

          <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-700 pt-3">
            ☑ A WhatsApp welcome message with OTP login link will be sent.
          </div>

          {err && (
            <div className="rounded border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-3 text-sm text-rose-800 dark:text-rose-300">
              {err}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50"
          >
            {submitting ? "Onboarding…" : "Onboard to Payroll →"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  readOnly,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        readOnly={readOnly}
        placeholder={placeholder}
        className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm ${
          readOnly
            ? "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400"
            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
        }`}
      />
    </label>
  );
}

function FieldDate({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}

function FieldSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
