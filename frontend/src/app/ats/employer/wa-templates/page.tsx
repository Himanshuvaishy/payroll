"use client";

import { useCallback, useEffect, useState } from "react";
import { getAtsToken } from "@/lib/api";

/**
 * Employer → WhatsApp Templates. Reusable canned messages for contacting
 * candidates over WhatsApp. Backend: Thn.Companies wa-template functions +
 * ThnWeb.Employer.WaTemplateController (/api/ats/employer/wa-templates).
 *
 * Three defaults (Shortlisted / Accepted / General) auto-seed per company
 * on first load. Bodies use {{name}} + {{job_title}} placeholders that get
 * filled in when a candidate is messaged. Create/edit/delete are
 * owner/admin only server-side (manage_templates) — viewers get a 403,
 * surfaced inline.
 */

type Template = {
  id: string;
  key: string;
  title: string;
  body: string;
};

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
    /* 204 */
  }
  if (!res.ok) {
    const msg =
      (body as { message?: string; error?: string })?.message ||
      (body as { error?: string })?.error ||
      `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return body;
}

// Derive a stable per-company key from the title for new templates.
function slugKey(title: string): string {
  return (
    title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "template"
  );
}

// Render a body with {{placeholders}} visually highlighted.
function renderBody(body: string) {
  return body.split(/(\{\{[^}]+\}\})/g).map((part, idx) =>
    /^\{\{[^}]+\}\}$/.test(part) ? (
      <span
        key={idx}
        className="rounded bg-indigo-100 dark:bg-indigo-900/40 px-1 text-indigo-700 dark:text-indigo-300"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export default function WaTemplatesPage() {
  const [items, setItems] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [form, setForm] = useState<null | { id: string | null; key: string; title: string; body: string }>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const body = (await atsFetch("/employer/wa-templates")) as {
        data: Template[];
      };
      setItems(body.data || []);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Could not load templates");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openNew() {
    setFormErr(null);
    setForm({ id: null, key: "", title: "", body: "" });
  }

  function openEdit(t: Template) {
    setFormErr(null);
    setForm({ id: t.id, key: t.key, title: t.title, body: t.body });
  }

  async function save() {
    if (!form) return;
    if (!form.title.trim() || !form.body.trim()) {
      setFormErr("Title and message are both required.");
      return;
    }
    setSaving(true);
    setFormErr(null);
    const payload = {
      key: form.id ? form.key : slugKey(form.title),
      title: form.title.trim(),
      body: form.body.trim(),
    };
    try {
      if (form.id) {
        await atsFetch(`/employer/wa-templates/${form.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await atsFetch("/employer/wa-templates", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setForm(null);
      await load();
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function remove(t: Template) {
    if (!window.confirm(`Delete the "${t.title}" template?`)) return;
    try {
      await atsFetch(`/employer/wa-templates/${t.id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((x) => x.id !== t.id));
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not delete");
    }
  }

  async function copy(t: Template) {
    try {
      await navigator.clipboard.writeText(t.body);
      setCopiedId(t.id);
      window.setTimeout(() => setCopiedId((c) => (c === t.id ? null : c)), 1500);
    } catch {
      /* clipboard blocked — no-op */
    }
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            WhatsApp Templates
          </h1>
          <span className="text-sm text-slate-500">{items.length}</span>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500"
        >
          + New template
        </button>
      </div>
      <p className="mb-5 max-w-3xl text-sm text-slate-500 dark:text-slate-400">
        Reusable WhatsApp messages for contacting candidates. Use{" "}
        <code className="rounded bg-slate-100 dark:bg-slate-800 px-1">
          {"{{candidate.name}}"}
        </code>{" "}
        and{" "}
        <code className="rounded bg-slate-100 dark:bg-slate-800 px-1">
          {"{{job.title}}"}
        </code>{" "}
        — they&apos;re filled in automatically when you message a candidate.
        Text in [SQUARE BRACKETS] is an intentional gap to fill before
        sending (time, salary, date).
      </p>

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading…</div>
      ) : loadErr ? (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
          {loadErr}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-500">
          No templates yet — click “New template”.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((t) => (
            <div
              key={t.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
            >
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                  {t.title}
                </h3>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => copy(t)}
                    className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    {copiedId === t.id ? "Copied ✓" : "Copy"}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(t)}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(t)}
                    className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    Delete
                  </button>
                </div>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {renderBody(t.body)}
              </p>
            </div>
          ))}
        </div>
      )}

      {form && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
          onClick={() => !saving && setForm(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-slate-100">
              {form.id ? "Edit template" : "New template"}
            </h2>
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Title
                </span>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className={inputCls}
                  placeholder="e.g. Interview reminder"
                  autoFocus
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Message
                </span>
                <textarea
                  value={form.body}
                  onChange={(e) => setForm({ ...form, body: e.target.value })}
                  rows={5}
                  className={inputCls}
                  placeholder="Hello {{candidate.name}}, your trial for {{job.title}} is scheduled for…"
                />
                <span className="mt-1 block text-[11px] text-slate-400">
                  Placeholders: {"{{candidate.name}}"}, {"{{job.title}}"}
                </span>
              </label>
            </div>
            {formErr && (
              <div className="mt-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
                {formErr}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setForm(null)}
                className="rounded-lg px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={save}
                className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {saving ? "Saving…" : form.id ? "Save changes" : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none";
