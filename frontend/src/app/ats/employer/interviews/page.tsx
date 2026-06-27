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

// Common location buckets — admin picks one of these in the dropdown.
// Anything outside these (specific office name, Google Meet link,
// phone number, etc.) goes via the "Other" path which reveals a
// free-text input. Per Om 2026-06-09 — "Location should be Remote,
// Face to face, or Other."
const LOCATION_PRESETS = ["Remote", "Face to face"];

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
  // null = closed, Interview = reschedule modal open editing this row.
  // Reuses the same modal component as the "Schedule interview" CTA so
  // reschedule gets the full form (date/time + duration + mode + status +
  // location + notes) instead of the bare-bones window.prompt() that
  // forced the user to type "2026-06-09 15:00" by hand. Per Himanshu
  // 2026-06-09 — prompt was ugly + the validation error banner came
  // from the prompt's naive datetime string failing backend parsing.
  const [editing, setEditing] = useState<Interview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Interviews list view — default to Upcoming so the dashboard's
  // "Upcoming interviews" link doesn't dump you into completed ones.
  // Per Himanshu 2026-06-25.
  const [view, setView] = useState<"upcoming" | "past" | "all">("upcoming");

  function isUpcomingInterview(i: Interview) {
    if (!i.scheduled_at) return false;
    const live = i.status === "scheduled" || i.status === "rescheduled";
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return live && new Date(i.scheduled_at) >= startOfToday;
  }

  const filtered = list.filter((i) =>
    view === "all"
      ? true
      : view === "upcoming"
        ? isUpcomingInterview(i)
        : !isUpcomingInterview(i),
  );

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

  // Soft-cancel: keep the row in history, just mark it cancelled. The old
  // behaviour hard-deleted on "Cancel" which lost the audit trail. Per ATS
  // CRUD audit 2026-06-25.
  async function cancelInterview(id: string) {
    if (
      !window.confirm(
        "Cancel this interview? It will be marked cancelled and kept in your history."
      )
    )
      return;
    await update(id, { status: "cancelled" });
  }

  // Hard-delete: actually remove the row (mistakes / test data). This is the
  // only path that calls DELETE now.
  async function removeInterview(id: string) {
    if (
      !window.confirm(
        "Permanently delete this interview? It will be removed from history and cannot be undone."
      )
    )
      return;
    setBusy(id);
    try {
      await api(`/ats/employer/interviews/${id}`, { method: "DELETE" });
      await reload();
    } catch (e: unknown) {
      const err = e as { body?: { error?: string }; message?: string };
      setError(err?.body?.error || err?.message || "Delete failed");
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
          onClick={() => {
            // Clear any stale error from a previous failed action so
            // the user doesn't see a confusing red banner while filling
            // out a fresh modal.
            setError(null);
            setShowModal(true);
          }}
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
          {/* Upcoming / Past / All filter — defaults to Upcoming. */}
          <div className="mb-4 flex flex-wrap gap-2">
            {(["upcoming", "past", "all"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
                  view === v
                    ? "bg-indigo-600 text-white"
                    : "border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                }`}
              >
                {v === "upcoming" ? "Upcoming" : v === "past" ? "Past" : "All"}
              </button>
            ))}
          </div>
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
                {filtered.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-10 text-center text-sm text-slate-500"
                    >
                      No {view === "all" ? "" : `${view} `}interviews.
                    </td>
                  </tr>
                ) : filtered.map((i) => {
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
                        {i.scheduled_at ? formatInterviewWhen(i.scheduled_at) : "—"}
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
                          onReschedule={() => setEditing(i)}
                          onCancel={() => cancelInterview(i.id)}
                          onDelete={() => removeInterview(i.id)}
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
            {filtered.length === 0 ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center text-sm text-slate-500">
                No {view === "all" ? "" : `${view} `}interviews.
              </div>
            ) : filtered.map((i) => {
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
                      {i.scheduled_at ? formatInterviewWhen(i.scheduled_at) : "—"}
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
                      onReschedule={() => setEditing(i)}
                      onCancel={() => cancelInterview(i.id)}
                      onDelete={() => removeInterview(i.id)}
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

      {editing && (
        <ScheduleModal
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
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
  onDelete,
}: {
  status: string;
  busy: boolean;
  onComplete: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onDelete: () => void;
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
      <button
        onClick={onReschedule}
        disabled={busy}
        className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
      >
        {live ? "Reschedule" : "Edit"}
      </button>
      {live && (
        <button
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-amber-300 dark:border-amber-700 px-2 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20 disabled:opacity-50"
        >
          Cancel
        </button>
      )}
      <button
        onClick={onDelete}
        disabled={busy}
        title="Delete permanently"
        className="rounded-md border border-rose-300 dark:border-rose-700 px-2 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
      >
        Delete
      </button>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────
// ScheduleModal
// ────────────────────────────────────────────────────────────────

// Same modal handles "Schedule interview" (no editing prop) and
// "Reschedule existing" (editing prop). In edit mode the applicant
// picker becomes a read-only chip + status defaults to "rescheduled"
// so admins don't have to remember to flip it.
function ScheduleModal({
  editing,
  onClose,
  onSaved,
}: {
  editing?: Interview | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEditing = !!editing;
  // datetime-local input expects YYYY-MM-DDTHH:MM in LOCAL time. The
  // stored scheduled_at is a UTC ISO string — convert it for the
  // initial value so the picker shows the same wall-clock time the
  // admin saw on the row. Without this conversion the picker would
  // show the UTC time which is ~5h30 behind IST.
  const initialScheduledAt = editing?.scheduled_at
    ? toLocalDatetimeInputValue(editing.scheduled_at)
    : "";

  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [applicationId, setApplicationId] = useState(
    editing?.application_id || ""
  );
  // Searchable applicant picker (the list can be long). Per Himanshu 2026-06-25.
  const [applicantQuery, setApplicantQuery] = useState("");
  const [applicantOpen, setApplicantOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(initialScheduledAt);
  const [durationMin, setDurationMin] = useState(
    editing?.duration_min ? String(editing.duration_min) : "30"
  );
  const [mode, setMode] = useState(editing?.mode || "in_person");
  const [location, setLocation] = useState(editing?.location || "");
  // Edit mode: default the status to "rescheduled" the first time the
  // admin opens the modal, otherwise keep the row's existing status.
  // The user can still flip it back via the dropdown if they're just
  // tweaking the notes or location without actually rescheduling.
  const [status, setStatus] = useState(
    isEditing && editing?.status === "scheduled"
      ? "rescheduled"
      : editing?.status || "scheduled"
  );
  const [notes, setNotes] = useState(editing?.notes || "");
  const [err, setErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Only load the applicant list when creating — edit mode locks the
    // applicant to whoever the row was created for (changing it would
    // semantically be "cancel this + schedule a new one").
    if (isEditing) return;

    api<{ data: Applicant[] }>("/ats/employer/applicants")
      .then((r) => setApplicants(r.data || []))
      .catch(() => setApplicants([]));
  }, [isEditing]);

  async function save() {
    setErr(null);
    if (!isEditing && !applicationId) {
      setErr("Pick an applicant first.");
      return;
    }
    if (!scheduledAt) {
      setErr("Pick a date + time.");
      return;
    }
    setSubmitting(true);
    try {
      // datetime-local sends naive "YYYY-MM-DDTHH:MM" with no timezone.
      // Backend Ecto :utc_datetime cast accepts this as UTC by default,
      // which would shift the wall-clock time by IST offset. Convert to
      // a real ISO with offset so the row lands at the time the admin
      // actually picked. Repro: previous reschedule via window.prompt
      // showed a "validation" error because of this exact issue.
      const isoWithTz = naiveToIsoWithLocalTz(scheduledAt);

      const body = {
        scheduled_at: isoWithTz,
        duration_min: durationMin ? parseInt(durationMin, 10) : null,
        mode,
        location: location || null,
        status,
        notes: notes || null,
      };

      if (isEditing && editing) {
        await api(`/ats/employer/interviews/${editing.id}`, {
          method: "PUT",
          body,
        });
      } else {
        await api("/ats/employer/interviews", {
          method: "POST",
          body: { ...body, application_id: applicationId },
        });
      }
      onSaved();
    } catch (e: unknown) {
      const error = e as {
        body?: { error?: string; details?: Record<string, string[]>; errors?: unknown };
        message?: string;
      };
      // Backend changeset failures return `{error: "validation", details:
      // {field: ["message"]}}`. Format the details into a readable list so
      // admins see "scheduled_at: must be in the future" instead of a
      // generic "validation". Fall back to plain `.error` for non-changeset
      // failures (403 forbidden, 404 not_found, etc.).
      const details = error?.body?.details;
      let errorMsg: string | undefined;
      if (details && typeof details === "object") {
        errorMsg = Object.entries(details)
          .map(([field, msgs]) => {
            const msgArr = Array.isArray(msgs) ? msgs : [String(msgs)];
            return `${field}: ${msgArr.join(", ")}`;
          })
          .join(" · ");
      }
      errorMsg = errorMsg || error?.body?.error || error?.message;
      setErr(errorMsg || (isEditing ? "Could not reschedule" : "Could not create interview"));
      setSubmitting(false);
    }
  }

  // For the read-only applicant chip in edit mode.
  // Filter the applicant list as the user types (name / phone / job).
  const applicantMatches = applicantQuery.trim()
    ? applicants.filter((a) => {
        const q = applicantQuery.trim().toLowerCase();
        return (
          (a.candidate?.name || "").toLowerCase().includes(q) ||
          (a.candidate?.phone || "").toLowerCase().includes(q) ||
          (a.job?.title || "").toLowerCase().includes(q)
        );
      })
    : applicants;

  const editingCandidate = editing
    ? candidateOf(editing).name || "—"
    : null;
  const editingJob = editing ? jobOf(editing).title : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {isEditing ? "Reschedule interview" : "Schedule interview"}
          </h2>
          {isEditing && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Update the time, mode, or notes — the existing row stays linked
              to the same candidate.
            </p>
          )}
        </div>

        <div className="px-5 py-4 space-y-4">
          {isEditing ? (
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Applicant
              </span>
              <div className="mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 px-3 py-2 text-sm text-slate-800 dark:text-slate-200">
                <span className="font-medium">{editingCandidate}</span>
                {editingJob && (
                  <span className="ml-1.5 text-slate-500">({editingJob})</span>
                )}
              </div>
            </div>
          ) : (
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Applicant
              </span>
              <div className="relative mt-1">
                <input
                  type="text"
                  value={applicantQuery}
                  onChange={(e) => {
                    setApplicantQuery(e.target.value);
                    setApplicationId("");
                    setApplicantOpen(true);
                  }}
                  onFocus={(e) => {
                    setApplicantOpen(true);
                    e.target.select();
                  }}
                  onBlur={() => setTimeout(() => setApplicantOpen(false), 150)}
                  placeholder="Search by name, phone, or job..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
                {applicantOpen && (
                  <div className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-lg">
                    {applicantMatches.length === 0 ? (
                      <div className="px-3 py-2 text-sm text-slate-500">
                        No matching applicants
                      </div>
                    ) : (
                      applicantMatches.map((a) => (
                        <button
                          type="button"
                          key={a.id}
                          onMouseDown={(e) => {
                            // Select on mousedown + preventDefault so the input
                            // does not blur-close the list before the pick lands.
                            e.preventDefault();
                            setApplicationId(a.id);
                            setApplicantQuery(
                              `${a.candidate?.name || "Unnamed"}${a.job?.title ? ` (${a.job.title})` : ""}`
                            );
                            setApplicantOpen(false);
                          }}
                          className={`block w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 dark:hover:bg-indigo-950/40 ${
                            a.id === applicationId
                              ? "bg-indigo-50 dark:bg-indigo-950/40 font-semibold text-slate-900 dark:text-slate-100"
                              : "text-slate-700 dark:text-slate-200"
                          }`}
                        >
                          {a.candidate?.name || "Unnamed"}
                          {a.job?.title ? ` (${a.job.title})` : ""}
                          {a.candidate?.phone ? (
                            <span className="text-xs text-slate-400">
                              {" "}&middot; {a.candidate.phone}
                            </span>
                          ) : null}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </label>
          )}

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

          {/* Location is a controlled dropdown of common interview
              setups + an "Other" escape hatch for everything else
              (HSR office, Google Meet link, video room IDs, etc.).
              Storing the dropdown choice verbatim as the location
              string keeps the backend schema unchanged — it's still
              a free-text field, the UI just constrains the most
              common values. Per Om 2026-06-09. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Location
              </span>
              <select
                value={LOCATION_PRESETS.includes(location) ? location : "Other"}
                onChange={(e) => {
                  const v = e.target.value;
                  // "Other" — clear so the text input becomes editable
                  // (user types whatever they need). Preset choices
                  // get stored verbatim.
                  setLocation(v === "Other" ? "" : v);
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                {LOCATION_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                <option value="Other">Other (type below)</option>
              </select>
            </label>

            {!LOCATION_PRESETS.includes(location) && (
              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Specify
                </span>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="HSR office, Google Meet link, etc."
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
                />
              </label>
            )}
          </div>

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
            {submitting
              ? "Saving…"
              : isEditing
                ? "Save changes"
                : "Schedule"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Format "2026-06-09T08:30:00Z" → "9 Jun 2026, 2:00 PM" — date first
// in DD Mon YYYY style + 12-hour clock. Replaces toLocaleString()
// which produced "6/9/2026, 3:00:00 PM" — ambiguous month/day order
// and seconds the admin never needs. Per Om 2026-06-09.
function formatInterviewWhen(utcIso: string): string {
  const d = new Date(utcIso);
  if (isNaN(d.getTime())) return "—";
  const datePart = d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timePart = d.toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

// Convert a UTC ISO string (what the backend stores) into the value
// shape that <input type="datetime-local"> expects:
//   "2026-06-09T20:30"   (YYYY-MM-DDTHH:MM in LOCAL time, no offset)
// Browser converts the input's value back to local on display, so we
// have to do the UTC → local shift here before slicing to length 16.
function toLocalDatetimeInputValue(utcIso: string): string {
  const d = new Date(utcIso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    d.getFullYear() +
    "-" +
    pad(d.getMonth() + 1) +
    "-" +
    pad(d.getDate()) +
    "T" +
    pad(d.getHours()) +
    ":" +
    pad(d.getMinutes())
  );
}

// Convert a naive "YYYY-MM-DDTHH:MM" string (datetime-local input
// value) into a full ISO with the browser's local timezone offset.
// The backend's :utc_datetime cast accepts ISO with offset and stores
// the equivalent UTC. Without the offset, naive parsing would land
// the row at midnight UTC of that wall-clock time — i.e. shifted by
// IST. Repro: the old window.prompt() reschedule sent
// "2026-06-09T15:00" and the backend either rejected it (validation
// banner) or stored the wrong instant.
function naiveToIsoWithLocalTz(naive: string): string {
  // Trust the browser: Date parses "YYYY-MM-DDTHH:MM" as local time.
  const d = new Date(naive);
  if (isNaN(d.getTime())) return naive;
  return d.toISOString();
}
