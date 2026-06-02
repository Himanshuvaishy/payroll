"use client";

/**
 * /admin/templates/[id] — edit one HR template, OR create a new one
 * when `id === "new"`. Live preview pane renders the body with sample
 * merge fields so admin can verify placeholders are spelled correctly
 * before saving.
 */

import { use, useEffect, useState, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

type Template = {
  id: number;
  code: string;
  title: string;
  category: string;
  body: string;
  channel: string;
  active: boolean;
  inserted_at: string;
  updated_at: string;
};

// Sample data used for live preview rendering — covers every field
// the seeded templates reference. The admin edits a template, sees
// what a real send would look like for this fake record. Once
// Phase 2 lands (per-employee send from /admin/employees/[id]) the
// employee.* keys come from the real employee row; trial.*,
// position, candidate.* are filled in at send-time by the admin in
// the Send dialog.
const SAMPLE_MERGE = {
  employee: {
    name: "Sample Employee",
    first_name: "Sample",
    date_of_joining: new Date().toISOString().slice(0, 10),
    shift_name: "Morning (7 AM – 4 PM)",
    shift_start_time: "07:00 AM",
    reporting_time: "07:00 AM",
    designation: "Cook",
    department: "Kitchen",
    last_working_date: "—",
  },
  company: {
    name: "The Salad House",
  },
  hr: {
    name: "Om",
  },
  // Fields the admin fills in when sending — kept in SAMPLE_MERGE so
  // the live preview renders cleanly instead of flagging them as
  // "unresolved placeholders".
  position: "Junior Software Engineer (ERP)",
  candidate: {
    name: "Sample Candidate",
    first_name: "Sample",
  },
  trial: {
    date: "2026-06-04",
    reporting_time: "2:00 PM",
    start_time: "2:30 PM",
    plating_time: "3:30 PM",
  },
  today: new Date().toISOString().slice(0, 10),
};

const CATEGORIES = [
  ["joining", "Joining"],
  ["trial", "Trial"],
  ["exit", "Exit / Relieving"],
  ["outreach", "Cold Outreach"],
  ["candidate", "Candidate"],
  ["other", "Other"],
] as const;

const CHANNELS = [
  ["any", "Any channel"],
  ["whatsapp", "WhatsApp"],
  ["sms", "SMS"],
  ["email", "Email"],
] as const;

function renderMerge(body: string, merge: Record<string, unknown>): string {
  return body.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (match, path) => {
    const parts = (path as string).split(".");
    let cur: unknown = merge;
    for (const p of parts) {
      if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[p];
      } else {
        return match;
      }
    }
    return String(cur ?? match);
  });
}

export default function TemplateEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const isNew = id === "new";

  const { me, loading } = useAuth();
  const router = useRouter();
  const canManage =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";

  const [form, setForm] = useState({
    code: "",
    title: "",
    category: "joining" as string,
    channel: "any" as string,
    body: "",
    active: true,
  });
  const [loadingTemplate, setLoadingTemplate] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!canManage) router.replace("/dashboard");
  }, [loading, canManage, router]);

  useEffect(() => {
    if (isNew || !canManage) return;
    void (async () => {
      try {
        const r = await api<{ data: Template }>(`/admin/templates/${id}`);
        setForm({
          code: r.data.code,
          title: r.data.title,
          category: r.data.category,
          channel: r.data.channel,
          body: r.data.body,
          active: r.data.active,
        });
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not load template");
      } finally {
        setLoadingTemplate(false);
      }
    })();
  }, [id, isNew, canManage]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setSavedMsg(null);

    if (!form.title.trim() || !form.body.trim() || !form.code.trim()) {
      setErr("Code, title, and body are required.");
      return;
    }

    setSaving(true);
    try {
      if (isNew) {
        const r = await api<{ data: Template }>("/admin/templates", {
          method: "POST",
          body: form,
        });
        router.replace(`/admin/templates/${r.data.id}`);
        setSavedMsg("Template created.");
      } else {
        await api(`/admin/templates/${id}`, { method: "PATCH", body: form });
        setSavedMsg("Saved.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (isNew) return;
    if (!confirm(`Delete "${form.title}"? This can't be undone.`)) return;
    try {
      await api(`/admin/templates/${id}`, { method: "DELETE" });
      router.replace("/admin/templates");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete");
    }
  }

  if (loading || !canManage) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        Loading…
      </div>
    );
  }

  if (loadingTemplate) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-slate-500">
        Loading template…
      </div>
    );
  }

  const rendered = renderMerge(form.body, SAMPLE_MERGE);
  const unresolvedPlaceholders = [
    ...rendered.matchAll(/\{\{[^}]+\}\}/g),
  ].map((m) => m[0]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={isNew ? "📝 New HR Template" : `📝 ${form.title || "Edit template"}`}
        subtitle={
          isNew
            ? "Reusable message — onboarding, trial invite, cold outreach, etc. Use {{employee.name}}-style placeholders that get filled in at send time."
            : "Edit the body, save, and the next send picks up the new copy."
        }
      />

      <div className="flex items-center justify-between gap-2">
        <Link
          href="/admin/templates"
          className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
        >
          ← Back to templates
        </Link>
        {!isNew && (
          <button
            type="button"
            onClick={remove}
            className="text-xs text-rose-600 dark:text-rose-400 hover:underline"
          >
            Delete template
          </button>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {err}
        </div>
      )}

      {savedMsg && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
          ✓ {savedMsg}
        </div>
      )}

      <form onSubmit={save} className="grid gap-5 lg:grid-cols-2">
        {/* Left column — form fields */}
        <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Template details
          </div>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Title *
            </span>
            <input
              type="text"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Joining Shift Timings"
              className={inputCls + " mt-1"}
              required
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Code *
            </span>
            <input
              type="text"
              value={form.code}
              onChange={(e) =>
                setForm({
                  ...form,
                  code: e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9_]/g, "_"),
                })
              }
              placeholder="joining_shift_timings"
              className={inputCls + " mt-1 font-mono"}
              required
              disabled={!isNew}
              title={
                isNew
                  ? "Lowercase letters / numbers / underscores. Used by the backend to reference this template."
                  : "Code can't be changed after creation."
              }
            />
            <span className="mt-0.5 block text-[10px] text-slate-500">
              {isNew
                ? "Lowercase letters / numbers / underscores. Code can't be changed later."
                : "Code is permanent."}
            </span>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Category *
              </span>
              <select
                value={form.category}
                onChange={(e) =>
                  setForm({ ...form, category: e.target.value })
                }
                className={inputCls + " mt-1"}
              >
                {CATEGORIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Channel
              </span>
              <select
                value={form.channel}
                onChange={(e) =>
                  setForm({ ...form, channel: e.target.value })
                }
                className={inputCls + " mt-1"}
              >
                {CHANNELS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Body *
            </span>
            <textarea
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              rows={16}
              placeholder={`Hi {{employee.first_name}},\n\nWelcome aboard! Your joining date is {{employee.date_of_joining}} and your shift is {{employee.shift_name}}.\n\nThanks,\n{{hr.name}}`}
              className={inputCls + " mt-1 font-mono text-xs leading-5"}
              required
            />
            <span className="mt-1 block text-[10px] text-slate-500">
              Use {`{{employee.name}}`}, {`{{employee.date_of_joining}}`},{" "}
              {`{{company.name}}`}, etc. See the list page for the full set
              of merge fields.
            </span>
          </label>

          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="rounded"
            />
            <span className="text-sm text-slate-700 dark:text-slate-300">
              Active — show this template in the picker
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Link
              href="/admin/templates"
              className="text-xs text-slate-600 dark:text-slate-400 hover:underline"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              {saving ? "Saving…" : isNew ? "Create template" : "Save changes"}
            </button>
          </div>
        </div>

        {/* Right column — live preview */}
        <div className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-4">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live preview
            </div>
            <span className="text-[10px] text-slate-500">
              Rendered with sample data
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-sm text-slate-800 dark:text-slate-100 whitespace-pre-line min-h-[20rem] font-sans leading-relaxed">
            {rendered.trim() || (
              <span className="text-slate-400 italic">
                Type in the body — your preview will appear here.
              </span>
            )}
          </div>

          {unresolvedPlaceholders.length > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <div className="font-semibold mb-1">
                ⚠️ Unresolved placeholders ({unresolvedPlaceholders.length})
              </div>
              <div className="font-mono text-[11px] flex flex-wrap gap-x-3 gap-y-0.5">
                {[...new Set(unresolvedPlaceholders)].map((p) => (
                  <span key={p}>{p}</span>
                ))}
              </div>
              <div className="mt-1 text-[10px]">
                These won't get replaced when the message sends. Check
                spelling against the merge-fields list on the previous
                page.
              </div>
            </div>
          )}

          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/60 dark:bg-slate-800/40 px-3 py-2 text-[10px] text-slate-600 dark:text-slate-400">
            <div className="font-semibold mb-1 text-slate-700 dark:text-slate-300">
              Sample data used for preview
            </div>
            <code className="font-mono text-[10px] leading-4 block whitespace-pre-wrap">
              {JSON.stringify(SAMPLE_MERGE, null, 2)}
            </code>
          </div>
        </div>
      </form>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:opacity-60 disabled:cursor-not-allowed";
