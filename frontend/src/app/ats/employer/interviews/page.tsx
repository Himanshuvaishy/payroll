"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Applicant = {
  id: string;
  status: string;
  candidate?: { id: string; name: string; phone: string; email?: string };
  job?: { id: string; title: string };
};

type Interview = {
  id: string;
  application_id?: string;
  scheduled_at: string;
  duration_min?: number | null;
  mode?: string | null;
  location?: string | null;
  status: string;
  notes?: string | null;
  candidate?: { id: string; name: string; phone?: string } | null;
  job?: { id: string; title: string } | null;
  // Sometimes the application is embedded
  application?: {
    id: string;
    candidate?: { id: string; name: string; phone?: string };
    job?: { id: string; title: string };
  } | null;
};

const MODE_OPTIONS = [
  { value: "in_person", label: "In-person" },
  { value: "video", label: "Video" },
  { value: "phone", label: "Phone" },
  { value: "walk_in", label: "Walk-in" },
];

const STATUS_BADGE: Record<string, string> = {
  scheduled: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  completed:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  cancelled: "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300",
  rescheduled:
    "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  no_show: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300",
};

function candidateOf(i: Interview): { name?: string; phone?: string } {
  return {
    name: i.candidate?.name || i.application?.candidate?.name,
    phone: i.candidate?.phone || i.application?.candidate?.phone,
  };
}
function jobOf(i: Interview): { title?: string } {
  return { title: i.job?.title || i.application?.job?.title };
}

export default function InterviewsPage() {
  const [list, setList] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const r = await api<{ data: Interview[] }>(`/ats/employer/interviews`);
      setList(r.data || []);
    } catch (e: unknown) {
      const err = e as { body?: { error?: string } };
      setError(err?.body?.error || "Could not load interviews");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function update(id: string, body: Record<string, unknown>) {
    setBusy(id);
    try {
      await api(`/ats/employer/interviews/${id}`, { method: "PUT", body });
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Update failed");
    } finally {
      setBusy(null);
    }
  }

  async function cancel(id: string) {
    if (!window.confirm("Cancel this interview?")) return;
    setBusy(id);
    try {
      await api(`/ats/employer/interviews/${id}`, { method: "DELETE" });
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Cancel failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Interviews
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Schedule and track candidate interviews.
          </p>
        </div>
        <button
          onClick={() => setShowModal(true)}
          className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
        >
          + Schedule interview
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-900/20 p-4 text-sm text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading…</div>
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <div className="text-4xl">🎯</div>
          <p className="mt-3 text-sm text-slate-500">
            No interviews scheduled yet.
          </p>
          <button
            onClick={() => setShowModal(true)}
            className="mt-4 inline-block rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition"
          >
            Schedule the first one →
          </button>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="text-left px-4 py-3">Candidate</th>
                  <th className="text-left px-4 py-3">Job</th>
                  <th className="text-left px-4 py-3">When</th>
                  <th className="text-left px-4 py-3">Duration</th>
                  <th className="text-left px-4 py-3">Mode</th>
                  <th className="text-left px-4 py-3">Location</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-right px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                {list.map((i) => {
                  const c = candidateOf(i);
                  const j = jobOf(i);
                  return (
                    <tr
                      key={i.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {c.name || "—"}
                        </div>
                        {c.phone && (
                          <div className="text-xs text-slate-500">{c.phone}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {j.title || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {i.scheduled_at
                          ? new Date(i.scheduled_at).toLocaleString()
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {i.duration_min ? `${i.duration_min} min` : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 capitalize">
                        {(i.mode || "—").replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {i.location || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                            STATUS_BADGE[i.status] ||
                            "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {i.status?.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <RowActions
                          status={i.status}
                          busy={busy === i.id}
                          onComplete={() =>
                            update(i.id, { status: "completed" })
                          }
                          onReschedule={() => {
                            const next = window.prompt(
                              "New date/time (YYYY-MM-DD HH:MM, local)?",
                              i.scheduled_at?.slice(0, 16).replace("T", " ") || ""
                            );
                            if (!next) return;
                            // Accept either YYYY-MM-DDTHH:MM or YYYY-MM-DD HH:MM
                            const iso = next.includes("T")
                              ? next
                              : next.replace(" ", "T");
                            update(i.id, {
                              scheduled_at: iso,
                              status: "rescheduled",
                            });
                          }}
                          onCancel={() => cancel(i.id)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {list.map((i) => {
              const c = candidateOf(i);
              const j = jobOf(i);
              return (
                <div
                  key={i.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {c.name || "—"}
                      </div>
                      <div className="text-xs text-slate-500">{j.title || "—"}</div>
                    </div>
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold capitalize shrink-0 ${
                        STATUS_BADGE[i.status] || "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {i.status?.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 space-y-0.5">
                    <div>
                      {i.scheduled_at
                        ? new Date(i.scheduled_at).toLocaleString()
                        : "—"}
                      {i.duration_min ? ` · ${i.duration_min} min` : ""}
                    </div>
                    {(i.mode || i.location) && (
                      <div>
                        <span className="capitalize">
                          {(i.mode || "").replace(/_/g, " ")}
                        </span>
                        {i.location ? ` · ${i.location}` : ""}
                      </div>
                    )}
                  </div>
                  <div className="pt-1">
                    <RowActions
                      status={i.status}
                      busy={busy === i.id}
                      onComplete={() => update(i.id, { status: "completed" })}
                      onReschedule={() => {
                        const next = window.prompt(
                          "New date/time (YYYY-MM-DD HH:MM, local)?",
                          i.scheduled_at?.slice(0, 16).replace("T", " ") || ""
                        );
                        if (!next) return;
                        const iso = next.includes("T")
                          ? next
                          : next.replace(" ", "T");
                        update(i.id, {
                          scheduled_at: iso,
                          status: "rescheduled",
                        });
                      }}
                      onCancel={() => cancel(i.id)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {showModal && (
        <ScheduleModal
          onClose={() => setShowModal(false)}
          onSaved={async () => {
            setShowModal(false);
            await reload();
          }}
        />
      )}

      <div className="text-xs text-slate-500">
        Tip: also see{" "}
        <Link
          href="/ats/employer/applicants"
          className="text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          applicants
        </Link>
        .
      </div>
    </div>
  );
}

function RowActions({
  status,
  busy,
  onComplete,
  onReschedule,
  onCancel,
}: {
  status: string;
  busy: boolean;
  onComplete: () => void;
  onReschedule: () => void;
  onCancel: () => void;
}) {
  const live = status === "scheduled" || status === "rescheduled";
  return (
    <div className="inline-flex items-center gap-1 flex-wrap">
      {live && (
        <button
          onClick={onComplete}
          disabled={busy}
          className="rounded-md border border-emerald-300 dark:border-emerald-700 px-2 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 disabled:opacity-50"
        >
          Complete
        </button>
      )}
      {live && (
        <button
          onClick={onReschedule}
          disabled={busy}
          className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          Reschedule
        </button>
      )}
      {live && (
        <button
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-rose-300 dark:border-rose-700 px-2 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
        >
          Cancel
        </button>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────
// ScheduleModal
// ────────────────────────────────────────────────────────────────

function ScheduleModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [applicationId, setApplicationId] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [durationMin, setDurationMin] = useState("30");
  const [mode, setMode] = useState("in_person");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("scheduled");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api<{ data: Applicant[] }>("/ats/employer/applicants")
      .then((r) => setApplicants(r.data || []))
      .catch(() => setApplicants([]));
  }, []);

  async function save() {
    setErr(null);
    if (!applicationId) {
      setErr("Pick an applicant first.");
      return;
    }
    if (!scheduledAt) {
      setErr("Pick a date + time.");
      return;
    }
    setSubmitting(true);
    try {
      await api("/ats/employer/interviews", {
        method: "POST",
        body: {
          application_id: applicationId,
          scheduled_at: scheduledAt,
          duration_min: durationMin ? parseInt(durationMin, 10) : null,
          mode,
          location: location || null,
          status,
          notes: notes || null,
        },
      });
      onSaved();
    } catch (e: unknown) {
      const error = e as { body?: { error?: string }; message?: string };
      setErr(
        error?.body?.error || error?.message || "Could not create interview"
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Schedule interview
          </h2>
        </div>

        <div className="px-5 py-4 space-y-4">
          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Applicant
            </span>
            <select
              value={applicationId}
              onChange={(e) => setApplicationId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">— pick one —</option>
              {applicants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.candidate?.name || "—"}
                  {a.job?.title ? ` (${a.job.title})` : ""}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Scheduled at
              </span>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Duration (min)
              </span>
              <input
                type="number"
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Mode
              </span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                {MODE_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Status
              </span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="scheduled">Scheduled</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
                <option value="rescheduled">Rescheduled</option>
                <option value="no_show">No-show</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Location
            </span>
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. HSR office / Google Meet link"
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Notes
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </label>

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
            onClick={save}
            disabled={submitting}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-bold shadow-sm disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Schedule"}
          </button>
        </div>
      </div>
    </div>
  );
}
