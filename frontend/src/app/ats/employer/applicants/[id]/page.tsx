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

  // Edit / delete CRUD state. Edit mode swaps the read-only header
  // into an inline form; delete shows a confirm dialog before
  // soft-deleting (status="withdrawn") the application.
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const STATUS_OPTIONS = [
    "applied",
    "shortlisted",
    "interview",
    "offered",
    "accepted",
    "hired",
    "joined",
    "rejected",
    "no_show",
    "withdrawn",
  ];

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

  // When entering edit mode, seed the form fields from the current row.
  function openEdit() {
    if (!applicant) return;
    setEditName(applicant.candidate?.name || "");
    setEditPhone(applicant.candidate?.phone || "");
    setEditEmail(applicant.candidate?.email || "");
    setEditStatus(applicant.status);
    setEditNotes(applicant.notes || "");
    setEditing(true);
  }

  // Save: parallelize candidate-patch + status-change + notes-change
  // since they hit different endpoints. Any single failure surfaces an
  // error and keeps edit mode open so the user can retry / fix.
  async function saveEdit() {
    if (!applicant) return;
    setSaving(true);
    setError(null);
    try {
      const requests: Promise<unknown>[] = [];

      // Candidate fields — patch if any changed
      const cFieldsChanged =
        editName !== (applicant.candidate?.name || "") ||
        editPhone !== (applicant.candidate?.phone || "") ||
        editEmail !== (applicant.candidate?.email || "");
      if (cFieldsChanged && applicant.candidate?.id) {
        requests.push(
          api(`/ats/employer/candidates/${applicant.candidate.id}`, {
            method: "PUT",
            body: { name: editName, phone: editPhone, email: editEmail },
          })
        );
      }

      // Status change — only if it actually differs.
      if (editStatus !== applicant.status) {
        requests.push(
          api(`/ats/employer/applicants/${applicant.id}/status`, {
            method: "PUT",
            body: { status: editStatus },
          })
        );
      }

      // Notes — only if changed.
      if (editNotes !== (applicant.notes || "")) {
        requests.push(
          api(`/ats/employer/applicants/${applicant.id}/note`, {
            method: "PUT",
            body: { notes: editNotes },
          })
        );
      }

      await Promise.all(requests);
      setEditing(false);
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function deleteApplication() {
    if (!applicant) return;
    setDeleting(true);
    try {
      await api(`/ats/employer/applicants/${applicant.id}`, { method: "DELETE" });
      router.push("/ats/employer/applicants");
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Delete failed");
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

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
        {editing ? (
          // ── Edit mode ──
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Edit candidate
              </h2>
              <button
                onClick={() => setEditing(false)}
                disabled={saving}
                className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <EditField label="Name" value={editName} onChange={setEditName} />
              <EditField label="Phone" value={editPhone} onChange={setEditPhone} placeholder="+91…" />
              <EditField label="Email" value={editEmail} onChange={setEditEmail} type="email" span2 />
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Status
                </span>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Notes
                </span>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Internal notes — interview feedback, references, etc."
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>
            </div>
            <div className="flex gap-2">
              <button
                onClick={saveEdit}
                disabled={saving}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
              <button
                onClick={() => setEditing(false)}
                disabled={saving}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          // ── View mode ──
          <>
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="min-w-0">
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
              <div className="flex flex-col items-end gap-2">
                <span
                  className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${
                    alreadyJoined
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  }`}
                >
                  {alreadyJoined ? `✓ Joined · ${a.payroll_employee_code || ""}` : a.status}
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    onClick={openEdit}
                    disabled={alreadyJoined}
                    className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                    title={alreadyJoined ? "Onboarded — edit via /admin/employees" : undefined}
                  >
                    ✏️ Edit
                  </button>
                  <button
                    onClick={() => setConfirmDelete(true)}
                    disabled={alreadyJoined}
                    className="rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-rose-950/20 px-3 py-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30 disabled:opacity-50"
                    title={alreadyJoined ? "Already joined — cannot delete" : "Remove from this job's pipeline"}
                  >
                    🗑 Delete
                  </button>
                </div>
              </div>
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
          </>
        )}
      </div>

      {/* Delete-confirm overlay. Soft-delete: flips status to
          "withdrawn" so the row drops off active lists but stays
          for audit. */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-3">
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Remove from pipeline?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {a.candidate?.name || "This candidate"} will be marked{" "}
              <strong>withdrawn</strong> for the job &quot;{a.job?.title}&quot; and
              will disappear from active lists. The record stays for audit
              and can be reactivated by changing status back.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={deleteApplication}
                disabled={deleting}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-medium text-white hover:bg-rose-400 disabled:opacity-60"
              >
                {deleting ? "Removing…" : "Remove"}
              </button>
            </div>
          </div>
        </div>
      )}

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

// Small inline-edit text input used inside the applicant detail
// edit panel. Matches the visual style of the OnboardDialog's Field
// helper but stays scoped to this file so import surface is clean.
function EditField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  span2,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  span2?: boolean;
}) {
  return (
    <label className={`block ${span2 ? "sm:col-span-2" : ""}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
      />
    </label>
  );
}
