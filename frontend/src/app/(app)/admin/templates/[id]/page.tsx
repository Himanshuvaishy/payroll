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
  ["verification", "Verification Documents"],
  ["other", "Other"],
] as const;

const CHANNELS = [
  ["any", "Any channel"],
  ["whatsapp", "WhatsApp"],
  ["sms", "SMS"],
  ["email", "Email"],
] as const;

// True for lines whose first visible glyph is a "section marker"
// emoji (✅ 🔥 📌 ⚠️ ❌ ✔️ ✨ 📋 ⭐ 🚀 🟢 🔴 🟡 🔵). These are the
// natural section headings in HR templates ("✅ 1. Personal
// Identification") — both the live preview and the PDF render them
// bold so the document structure reads at a glance.
function isSectionHeading(line: string): boolean {
  // Strip leading whitespace once, then look at the first chars.
  const s = line.replace(/^\s+/, "");
  if (!s) return false;
  return /^(?:✅|✔️|🔥|📌|⚠️|❌|✨|📋|⭐|🚀|🟢|🔴|🟡|🔵)/u.test(s);
}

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

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(rendered);
      setSavedMsg("Copied to clipboard.");
      setTimeout(() => setSavedMsg(null), 2000);
    } catch {
      setErr("Could not copy. Select the preview text and Ctrl+C instead.");
    }
  }

  // Download the rendered preview as a PDF by opening a new window with
  // a clean print-stylesheet view and auto-triggering the browser's
  // print dialog. User picks "Save as PDF" — zero new deps, perfect
  // Unicode (✅ ₹ – etc.) and emoji support via the browser's own font
  // stack. Falls back gracefully if the popup is blocked.
  function downloadAsPdf() {
    const safeTitle = (form.title || "Template").replace(/[^a-zA-Z0-9 _.-]/g, "");
    const escapedTitle = safeTitle
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    function escapeHtml(s: string) {
      return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    // Convert the rendered body into line-by-line HTML so we can bold
    // major section headings (lines that start with a check / pin /
    // fire / warning emoji — typical "section header" markers in HR
    // templates). Bullets (- ...) get a tiny indent so the section
    // structure reads at a glance.
    const bodyHtml = rendered
      .split("\n")
      .map((raw) => {
        const line = raw;
        const trimmed = line.trim();
        if (trimmed === "") return '<div class="spacer"></div>';
        if (isSectionHeading(trimmed)) {
          return `<div class="section">${escapeHtml(line)}</div>`;
        }
        if (/^[-•]\s/.test(trimmed)) {
          return `<div class="item">${escapeHtml(line)}</div>`;
        }
        return `<div class="line">${escapeHtml(line)}</div>`;
      })
      .join("\n");

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapedTitle}</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
    color: #1f2937;
    font-size: 13px;
    line-height: 1.55;
    padding: 24px 28px;
    max-width: 760px;
    margin: 0 auto;
  }
  h1 {
    font-size: 18px;
    margin: 0 0 18px 0;
    color: #111827;
    border-bottom: 1px solid #e5e7eb;
    padding-bottom: 8px;
  }
  .section {
    font-weight: 700;
    font-size: 14px;
    color: #111827;
    margin-top: 14px;
    margin-bottom: 2px;
  }
  .item {
    margin-left: 14px;
  }
  .line { }
  .spacer { height: 8px; }
  .meta {
    font-size: 10px;
    color: #6b7280;
    margin-top: 24px;
    border-top: 1px solid #e5e7eb;
    padding-top: 8px;
  }
  @media print {
    body { padding: 0; }
    .no-print { display: none; }
  }
</style>
</head>
<body>
  <h1>${escapedTitle}</h1>
  ${bodyHtml}
  <div class="meta">Generated from Amigo PayRoll · ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</div>
  <script>
    window.addEventListener('load', function() {
      setTimeout(function() { window.print(); }, 200);
    });
  </script>
</body>
</html>`;

    const w = window.open("", "_blank", "width=820,height=900");
    if (!w) {
      setErr("Browser blocked the popup. Allow popups for payroll.amigo.gg and try again.");
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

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
              Use placeholders like {`{{employee.name}}`},{" "}
              {`{{employee.date_of_joining}}`}, {`{{company.name}}`},{" "}
              {`{{hr.name}}`}, {`{{today}}`}. The live preview on the right
              flags any unknown placeholders before you save.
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
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live preview
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyToClipboard}
                disabled={!rendered.trim()}
                title="Copy preview text — paste into WhatsApp, email, etc."
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                📋 Copy
              </button>
              <button
                type="button"
                onClick={downloadAsPdf}
                disabled={!rendered.trim()}
                title="Open a printable view — choose Save as PDF in the print dialog"
                className="inline-flex items-center gap-1 rounded-md border border-indigo-300 dark:border-indigo-600 bg-indigo-500 hover:bg-indigo-400 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40"
              >
                📄 Download PDF
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-sm text-slate-800 dark:text-slate-100 min-h-[20rem] font-sans leading-relaxed">
            {rendered.trim() ? (
              <RenderedPreview text={rendered} />
            ) : (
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
        </div>
      </form>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 disabled:opacity-60 disabled:cursor-not-allowed";

// Render the template text with section-heading lines bolded. Matches
// the same rule used inside downloadAsPdf so the preview and the PDF
// stay visually identical.
function RenderedPreview({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-0.5">
      {lines.map((line, i) => {
        if (line.trim() === "") {
          return <div key={i} className="h-3" aria-hidden />;
        }
        if (isSectionHeading(line)) {
          return (
            <div
              key={i}
              className="font-bold text-[15px] text-slate-900 dark:text-slate-100 mt-2"
            >
              {line}
            </div>
          );
        }
        if (/^[-•]\s/.test(line.trim())) {
          return (
            <div key={i} className="pl-3">
              {line}
            </div>
          );
        }
        return <div key={i}>{line}</div>;
      })}
    </div>
  );
}
