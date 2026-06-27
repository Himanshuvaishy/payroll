"use client";

/**
 * Employer → Career & Salary Guide. EDITABLE reference: kitchen/culinary
 * career ladder with monthly salary bands + typical experience.
 * DB-backed CRUD (thn_career_levels) via /api/ats/employer/career-levels.
 * Per Himanshu 2026-06-26 ("these should be CRUD operations there").
 */

import { useCallback, useEffect, useState } from "react";
import { Pencil, Trash2, Plus } from "lucide-react";
import { getAtsToken } from "@/lib/api";

type Level = {
  id: string;
  position: number;
  title: string;
  abbr: string | null;
  salary: string | null;
  experience: string | null;
};

type Draft = {
  title: string;
  abbr: string;
  salary: string;
  experience: string;
  position: string;
};

const EMPTY: Draft = { title: "", abbr: "", salary: "", experience: "", position: "" };

function atsBase() {
  return (
    process.env.NEXT_PUBLIC_API_BASE?.replace(/\/api\/v1\/?$/, "/api/ats") ||
    "/api/ats"
  );
}

async function atsFetch(path: string, init?: RequestInit) {
  const res = await fetch(`${atsBase()}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${getAtsToken() || ""}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const b = body as { message?: string; error?: string } | null;
    throw new Error(b?.message || b?.error || `Request failed (${res.status})`);
  }
  return body;
}

export default function CareerGuidePage() {
  const [levels, setLevels] = useState<Level[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Level | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const body = (await atsFetch("/employer/career-levels")) as { data: Level[] };
      setLevels(body.data || []);
    } catch (e) {
      setErr((e as Error).message);
      setLevels([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openAdd() {
    setErr(null);
    setDraft(EMPTY);
    setEditing(null);
    setAdding(true);
  }

  function openEdit(l: Level) {
    setErr(null);
    setDraft({
      title: l.title,
      abbr: l.abbr || "",
      salary: l.salary || "",
      experience: l.experience || "",
      position: String(l.position ?? ""),
    });
    setAdding(false);
    setEditing(l);
  }

  function closeDialog() {
    setAdding(false);
    setEditing(null);
    setDraft(EMPTY);
  }

  const dialogOpen = adding || editing !== null;

  async function save() {
    if (!draft.title.trim()) {
      setErr("Designation is required.");
      return;
    }
    setBusy(true);
    setErr(null);
    const payload: Record<string, unknown> = {
      title: draft.title.trim(),
      abbr: draft.abbr.trim() || null,
      salary: draft.salary.trim() || null,
      experience: draft.experience.trim() || null,
    };
    if (draft.position.trim() !== "") payload.position = Number(draft.position);
    try {
      if (editing) {
        await atsFetch(`/employer/career-levels/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await atsFetch("/employer/career-levels", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      closeDialog();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(l: Level) {
    if (!window.confirm(`Delete "${l.title}" from the salary guide?`)) return;
    setBusy(true);
    setErr(null);
    try {
      await atsFetch(`/employer/career-levels/${l.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-5xl">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Kitchen / Culinary Career &amp; Salary Guide
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Designation-wise approximate monthly salary and typical experience (India). Editable.
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 transition"
        >
          <Plus className="h-4 w-4" strokeWidth={2.2} /> Add level
        </button>
      </div>

      {err && !dialogOpen && (
        <p className="mb-3 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </p>
      )}

      {/* Column header — desktop only */}
      <div className="hidden sm:flex items-center gap-3 px-4 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
        <div className="flex-1">Designation</div>
        <div className="w-36 text-right">Monthly Salary</div>
        <div className="w-40 text-right">Typical Experience</div>
        <div className="w-16 text-right">Actions</div>
      </div>

      {/* List */}
      {levels === null ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 px-4 py-6">Loading…</p>
      ) : levels.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-8 text-center">
          No levels yet. Click <span className="font-medium">Add level</span> to build the chart.
        </p>
      ) : (
        <ol className="space-y-2">
          {levels.map((l, i) => (
            <li
              key={l.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 hover:border-indigo-300 dark:hover:border-indigo-700 transition"
            >
              {/* badge + designation */}
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 text-sm font-bold tabular-nums">
                  {i + 1}
                </span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {l.title}
                  {l.abbr ? (
                    <span className="ml-2 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400 align-middle">
                      {l.abbr}
                    </span>
                  ) : null}
                </span>
              </div>

              {/* salary */}
              <div className="pl-11 sm:pl-0 sm:w-36 sm:text-right">
                {l.salary ? (
                  <span className="inline-block rounded-lg bg-emerald-50 dark:bg-emerald-950/40 px-2 py-1 text-sm font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {l.salary}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">—</span>
                )}
              </div>

              {/* experience */}
              <div className="pl-11 sm:pl-0 sm:w-40 sm:text-right text-xs text-slate-500 dark:text-slate-400">
                {l.experience || "—"}
              </div>

              {/* actions */}
              <div className="pl-11 sm:pl-0 sm:w-16 flex items-center sm:justify-end gap-1">
                <button
                  type="button"
                  onClick={() => openEdit(l)}
                  disabled={busy}
                  title="Edit"
                  className="inline-flex items-center justify-center rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
                <button
                  type="button"
                  onClick={() => remove(l)}
                  disabled={busy}
                  title="Delete"
                  className="inline-flex items-center justify-center rounded border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-1.5 text-rose-600 dark:text-rose-300 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}

      {/* Disclaimer */}
      <p className="mt-6 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
        Note: Figures are approximate and may vary by city, hotel brand, and property category.
      </p>

      {/* Add / Edit dialog */}
      {dialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={closeDialog}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              {editing ? "Edit level" : "Add level"}
            </h2>
            <div className="space-y-3">
              <Field label="Designation *" value={draft.title} placeholder="e.g. Commis II" onChange={(v) => setDraft({ ...draft, title: v })} />
              <Field label="Abbreviation" value={draft.abbr} placeholder="e.g. DCDP" onChange={(v) => setDraft({ ...draft, abbr: v })} />
              <Field label="Monthly salary" value={draft.salary} placeholder="e.g. ₹18,000 – ₹23,000" onChange={(v) => setDraft({ ...draft, salary: v })} />
              <Field label="Typical experience" value={draft.experience} placeholder="e.g. 1–2 years" onChange={(v) => setDraft({ ...draft, experience: v })} />
              <Field label="Order" value={draft.position} placeholder="auto (adds to end)" type="number" onChange={(v) => setDraft({ ...draft, position: v })} />
            </div>
            {err && <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">{err}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDialog}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={save}
                disabled={busy}
                className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  placeholder,
  type = "text",
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  type?: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
      />
    </label>
  );
}
