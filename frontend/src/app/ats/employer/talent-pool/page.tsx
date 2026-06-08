"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { api, getAtsToken } from "@/lib/api";

type Candidate = {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  college: string | null;
  resume_url: string | null;
  inserted_at: string;
  // Number of non-withdrawn applications this candidate has across
  // all of this employer's jobs.
  active_applications: number;
  // Most-recent application: status + job title. Both null if the
  // candidate is still in the pool (no application yet). Drives the
  // status pill on the list row so Divya can see "interview" /
  // "hired" without opening the candidate.
  latest_status: string | null;
  latest_job_title: string | null;
  latest_job_id: string | null;
  latest_status_at: string | null;
};

// Date-range filter presets. Each preset resolves to a {from, to}
// pair when picked; backend uses inserted_at to filter. "custom" is
// a special key — picking it shows two date inputs.
type Preset = "all" | "today" | "last_7" | "this_month" | "last_month" | "custom";

const PRESETS: Array<{ key: Preset; label: string }> = [
  { key: "all", label: "All time" },
  { key: "today", label: "Today" },
  { key: "last_7", label: "Last 7 days" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "custom", label: "Custom" },
];

/**
 * Sourced-candidates list. Everyone imported via /ats/employer/import
 * lands here. Each row shows the current pipeline status (if any)
 * so Divya knows whether they're still cold (no application) or
 * already moving (applied / interview / hired / etc.).
 *
 * Filter row + URL state — the active preset persists in the URL
 * (?preset=last_7 / ?from=...&to=...) so the page is shareable +
 * bookmarkable. Refresh keeps the filter intact.
 */
function TalentPoolInner() {
  const params = useSearchParams();
  const highlight = params.get("candidate");

  // Filter state. The chip + custom range mirror to the URL so a
  // page refresh (or someone sharing the URL) gets the same view.
  const urlPreset = (params.get("preset") as Preset) || "all";
  const urlFrom = params.get("from") || "";
  const urlTo = params.get("to") || "";
  const [preset, setPreset] = useState<Preset>(urlPreset);
  const [customFrom, setCustomFrom] = useState<string>(urlFrom);
  const [customTo, setCustomTo] = useState<string>(urlTo);

  const [rows, setRows] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Inline edit / delete modals. Holding the whole candidate (not
  // just id) so the modals can pre-fill fields without a second
  // round-trip.
  const [editTarget, setEditTarget] = useState<Candidate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Candidate | null>(null);

  // Resolve the active preset into concrete ISO dates. "custom" reads
  // the from/to inputs; everything else computes against today's
  // LOCAL calendar date — toISOString() would convert to UTC, which
  // in IST (UTC+5:30) means a click at 2pm local on Jun 8 produces
  // "Jun 7" because IST-midnight = UTC 18:30 prior day. Repro:
  // Himanshu 2026-06-08 — clicked "Today", chip looked active but
  // the list went empty because the request sent from=2026-06-07.
  const range = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Local-tz YYYY-MM-DD (NOT UTC). Use the getter family so the
    // returned string matches the user's wall-clock day.
    const iso = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    switch (preset) {
      case "today":
        return { from: iso(today), to: iso(today) };

      case "last_7": {
        const back = new Date(today);
        back.setDate(back.getDate() - 6);
        return { from: iso(back), to: iso(today) };
      }

      case "this_month": {
        const start = new Date(today.getFullYear(), today.getMonth(), 1);
        return { from: iso(start), to: iso(today) };
      }

      case "last_month": {
        const start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        const end = new Date(today.getFullYear(), today.getMonth(), 0);
        return { from: iso(start), to: iso(end) };
      }

      case "custom":
        return { from: customFrom || null, to: customTo || null };

      case "all":
      default:
        return { from: null, to: null };
    }
  }, [preset, customFrom, customTo]);

  // Mirror filter state into the URL (replaceState — no history pollution).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams();
    if (preset !== "all") sp.set("preset", preset);
    if (preset === "custom") {
      if (customFrom) sp.set("from", customFrom);
      if (customTo) sp.set("to", customTo);
    }
    if (highlight) sp.set("candidate", highlight);
    const qs = sp.toString();
    const url = qs ? `?${qs}` : window.location.pathname;
    window.history.replaceState({}, "", url);
  }, [preset, customFrom, customTo, highlight]);

  useEffect(() => {
    async function load() {
      setLoading(true);
      setErr(null);
      try {
        const base =
          process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
          "/api/ats";

        const qs = new URLSearchParams();
        if (range.from) qs.set("from", range.from);
        if (range.to) qs.set("to", range.to);
        const suffix = qs.toString() ? `?${qs}` : "";

        const r = await fetch(`${base}/employer/talent-pool${suffix}`, {
          headers: { authorization: `Bearer ${getAtsToken() || ""}` },
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const body = (await r.json()) as { data: Candidate[] };
        setRows(body.data);
      } catch (e) {
        setErr((e as Error).message || "Couldn't load talent pool");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [range.from, range.to]);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Talent pool
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Candidates whose resumes you&apos;ve imported. The{" "}
            <span className="font-medium">status pill</span> shows the latest
            pipeline state — sourced candidates without a status are still
            waiting to be added to a job.
          </p>
        </div>
        <Link
          href="/ats/employer/import"
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
        >
          📥 Import resumes
        </Link>
      </div>

      {/* Filter chips */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => {
            const active = preset === p.key;
            return (
              <button
                key={p.key}
                onClick={() => setPreset(p.key)}
                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                  active
                    ? "border-indigo-400 bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 font-medium"
                    : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        {/* Custom-range inputs only when "Custom" is picked. Both
            optional — leave from empty for "everything up to to". */}
        {preset === "custom" && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">From</span>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">To</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </label>
            {(customFrom || customTo) && (
              <button
                onClick={() => {
                  setCustomFrom("");
                  setCustomTo("");
                }}
                className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {loading && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          Loading…
        </div>
      )}

      {err && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {!loading && !err && rows.length === 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center text-sm text-slate-500">
          {preset === "all" ? (
            <>
              Nothing here yet — head to{" "}
              <Link
                href="/ats/employer/import"
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Import resumes
              </Link>{" "}
              to drop your first batch of PDFs.
            </>
          ) : (
            <>
              No candidates imported in this date range. Try{" "}
              <button
                onClick={() => setPreset("all")}
                className="text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                All time
              </button>{" "}
              or pick a different range.
            </>
          )}
        </div>
      )}

      {!loading && rows.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800 text-left text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2">Candidate</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Phone</th>
                <th className="px-4 py-2">Email</th>
                <th className="px-4 py-2">Education</th>
                <th className="px-4 py-2">Added</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className={`border-t border-slate-200 dark:border-slate-700/60 ${
                    highlight === r.id ? "bg-indigo-50 dark:bg-indigo-950/30" : ""
                  }`}
                >
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                    {r.name || (
                      <span className="italic text-slate-400">(no name)</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill
                      status={r.latest_status}
                      job={r.latest_job_title}
                      count={r.active_applications}
                    />
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {r.phone}
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                    {r.email || <span className="italic text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                    {r.college || <span className="italic text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {new Date(r.inserted_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setEditTarget(r)}
                        className="rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
                        title="Edit name, phone, email"
                      >
                        ✏️ Edit
                      </button>
                      <button
                        onClick={() => setDeleteTarget(r)}
                        className="rounded-md border border-rose-300 dark:border-rose-700 bg-white dark:bg-rose-950/20 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                        title="Remove from talent pool"
                      >
                        🗑
                      </button>
                      <Link
                        href={`/ats/employer/talent-pool/${r.id}`}
                        className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap pl-1"
                      >
                        Open →
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Inline edit modal — same name/phone/email PUT as the
          applicant detail page uses; reload the list on success so
          the row reflects the new values. */}
      {editTarget && (
        <EditCandidateModal
          candidate={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={(updated) => {
            setRows((prev) =>
              prev.map((r) =>
                r.id === updated.id
                  ? { ...r, name: updated.name, phone: updated.phone, email: updated.email }
                  : r
              )
            );
            setEditTarget(null);
          }}
        />
      )}

      {/* Delete confirm — soft-delete (User.active=false). Pool query
          filters on active=true so the row drops out of the list
          after success. */}
      {deleteTarget && (
        <DeleteCandidateModal
          candidate={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(id) => {
            setRows((prev) => prev.filter((r) => r.id !== id));
            setDeleteTarget(null);
          }}
        />
      )}
    </div>
  );
}

function EditCandidateModal({
  candidate,
  onClose,
  onSaved,
}: {
  candidate: Candidate;
  onClose: () => void;
  onSaved: (c: { id: string; name: string | null; phone: string; email: string | null }) => void;
}) {
  const [name, setName] = useState(candidate.name || "");
  const [phone, setPhone] = useState(candidate.phone || "");
  const [email, setEmail] = useState(candidate.email || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const r = await api<{
        data: { id: string; name: string | null; phone: string; email: string | null };
      }>(`/ats/employer/candidates/${candidate.id}`, {
        method: "PUT",
        body: { name: name.trim(), phone: phone.trim(), email: email.trim() || null },
      });
      onSaved(r.data);
    } catch (e: unknown) {
      const er = e as { body?: { error?: string }; message?: string };
      setErr(er?.body?.error || er?.message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Edit candidate
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Name, phone, and email are shared across all of this candidate&apos;s
            applications.
          </p>
        </div>
        <div className="space-y-2">
          <ModalField label="Name" value={name} onChange={setName} />
          <ModalField label="Phone" value={phone} onChange={setPhone} placeholder="+91…" />
          <ModalField label="Email" value={email} onChange={setEmail} type="email" />
        </div>
        {err && (
          <div className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving || (!name.trim() && !phone.trim() && !email.trim())}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DeleteCandidateModal({
  candidate,
  onClose,
  onDeleted,
}: {
  candidate: Candidate;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm() {
    setDeleting(true);
    setErr(null);
    try {
      await api(`/ats/employer/candidates/${candidate.id}`, { method: "DELETE" });
      onDeleted(candidate.id);
    } catch (e: unknown) {
      const er = e as { body?: { error?: string }; message?: string };
      setErr(er?.body?.error || er?.message || "Delete failed");
    } finally {
      setDeleting(false);
    }
  }

  const label = candidate.name || candidate.phone || "this candidate";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 shadow-xl border border-slate-200 dark:border-slate-700 p-5 space-y-3">
        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          Remove from talent pool?
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          <strong>{label}</strong> will be hidden from the talent pool.
          Existing applications + resume stay on file for audit. You can
          ask a platform admin to reactivate the candidate if needed.
        </p>
        {err && (
          <div className="rounded-md bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            onClick={onClose}
            disabled={deleting}
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={confirm}
            disabled={deleting}
            className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-medium text-white hover:bg-rose-400 disabled:opacity-60"
          >
            {deleting ? "Removing…" : "Remove"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ModalField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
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

// Status pill — emerald for hired/joined, amber for active states,
// rose for rejected/no_show, slate for sourced (no application yet).
// Matches the colour vocabulary used on /ats/employer/applicants so
// the visual language is consistent across the two pages.
function StatusPill({
  status,
  job,
  count,
}: {
  status: string | null;
  job: string | null;
  count: number;
}) {
  if (!status) {
    return (
      <span className="inline-flex rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-400">
        sourced
      </span>
    );
  }

  const palette: Record<string, string> = {
    applied:
      "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300",
    shortlisted:
      "bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300",
    interview:
      "bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300",
    offered:
      "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300",
    accepted:
      "bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300",
    hired:
      "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    joined:
      "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300",
    rejected: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    no_show: "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300",
    withdrawn:
      "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400",
  };

  const cls = palette[status] || palette.applied;

  return (
    <div className="flex flex-col gap-0.5">
      <span
        className={`inline-flex w-fit rounded-full px-2 py-0.5 text-[10px] font-medium ${cls}`}
        title={job ? `On "${job}"` : undefined}
      >
        {status}
        {count > 1 && (
          <span className="ml-1 text-[9px] opacity-70">· +{count - 1}</span>
        )}
      </span>
      {job && (
        <span className="text-[10px] text-slate-500 truncate max-w-[200px]" title={job}>
          {job}
        </span>
      )}
    </div>
  );
}

export default function TalentPoolPage() {
  return (
    <Suspense fallback={<div className="text-sm text-slate-500">Loading…</div>}>
      <TalentPoolInner />
    </Suspense>
  );
}
