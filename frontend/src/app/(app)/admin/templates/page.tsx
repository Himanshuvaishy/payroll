"use client";

/**
 * /admin/templates — list HR message templates.
 *
 * Owner / admin / HR can view + create + edit + delete. Each company
 * has its own templates (seeded from Om's HR_Templates.pdf when the
 * migration ran). Future: per-employee "Send Message" on
 * /admin/employees/[id] will pick a template from this list.
 *
 * Backend: PayrollWeb.AdminTemplateController + Payroll.HR.Templates.
 */

import { useEffect, useRef, useState } from "react";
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
  sort_order: number;
  inserted_at: string;
  updated_at: string;
};

type Meta = {
  categories: string[];
  channels: string[];
};

// Built-in starter labels. Custom categories created via "+ New
// category" on the template form fall through to the title-case
// helper below.
const CATEGORY_LABEL: Record<string, string> = {
  joining: "Joining",
  trial: "Trial",
  exit: "Exit / Relieving",
  outreach: "Cold Outreach",
  candidate: "Candidate",
  verification: "Verification Documents",
  other: "Other",
};

// "performance_review" → "Performance Review". Keeps category chips
// readable for whatever the admin types.
function labelFor(code: string): string {
  if (CATEGORY_LABEL[code]) return CATEGORY_LABEL[code];
  return code
    .split(/[_-]+/)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(" ");
}

const CATEGORY_TONE: Record<string, string> = {
  joining: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  trial: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  exit: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  outreach: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  candidate: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  verification: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
  other: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
};

// Pool of tones we cycle through for custom (non-built-in)
// categories so each one gets a stable, deterministic color based
// on its name. Hash the string → pick from this palette.
const CUSTOM_TONE_POOL = [
  "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
  "bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-500/30",
  "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30",
  "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
  "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30",
  "bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-500/30",
];

function toneFor(code: string): string {
  if (CATEGORY_TONE[code]) return CATEGORY_TONE[code];
  // Deterministic pick from the pool based on the code's char codes
  // — so "announcement" always lands on the same tone across reloads.
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h + code.charCodeAt(i)) | 0;
  return CUSTOM_TONE_POOL[Math.abs(h) % CUSTOM_TONE_POOL.length];
}

export default function TemplatesPage() {
  const { me, loading } = useAuth();
  const router = useRouter();
  const canManage =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";

  const [templates, setTemplates] = useState<Template[]>([]);
  const [meta, setMeta] = useState<Meta>({ categories: [], channels: [] });
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // Drag-drop state: which card is being dragged, which card we're
  // hovering over, and whether a save is in flight. We persist on
  // drop, not on every dragover, so a single drag → exactly one
  // POST to /admin/templates/reorder.
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderHint, setReorderHint] = useState<string | null>(null);
  const reorderTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!canManage) router.replace("/dashboard");
  }, [loading, canManage, router]);

  async function load() {
    setListLoading(true);
    setErr(null);
    try {
      const r = await api<{ data: Template[]; meta: Meta }>("/admin/templates");
      setTemplates(r.data);
      if (r.meta) setMeta(r.meta);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load templates");
    } finally {
      setListLoading(false);
    }
  }

  useEffect(() => {
    if (canManage) void load();
  }, [canManage]);

  // ---------- drag-drop reorder ----------
  // We reorder the WHOLE templates array (not just the filtered slice)
  // because sort_order is a global property. Moving "Cold Outreach -
  // Placement Coordinator" up means it sorts higher across all views.
  // Persist with one POST per drop; rolls back the local state if
  // the request fails.
  async function persistReorder(next: Template[]) {
    if (reorderTimer.current) clearTimeout(reorderTimer.current);
    setReorderBusy(true);
    setReorderHint(null);
    const prev = templates;
    setTemplates(next);
    try {
      const items = next.map((t, idx) => ({ id: t.id, sort_order: idx }));
      await api("/admin/templates/reorder", {
        method: "POST",
        body: { items },
      });
      setReorderHint("Order saved.");
      reorderTimer.current = setTimeout(() => setReorderHint(null), 2000);
    } catch (e) {
      // Roll back so the order admins see matches what the DB has.
      setTemplates(prev);
      setErr(e instanceof Error ? e.message : "Could not save new order");
    } finally {
      setReorderBusy(false);
    }
  }

  function moveTemplate(sourceId: number, targetId: number) {
    if (sourceId === targetId) return;
    const from = templates.findIndex((t) => t.id === sourceId);
    const to = templates.findIndex((t) => t.id === targetId);
    if (from === -1 || to === -1) return;
    const next = templates.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    // Update local sort_order so the next render sorts identically
    // even before the backend round-trip resolves.
    next.forEach((t, idx) => (t.sort_order = idx));
    void persistReorder(next);
  }

  async function remove(t: Template) {
    if (
      !confirm(
        `Delete "${t.title}"? This template will no longer be available for use.`,
      )
    )
      return;
    try {
      await api(`/admin/templates/${t.id}`, { method: "DELETE" });
      await load();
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

  const filtered = templates.filter((t) => {
    if (filter !== "all" && t.category !== filter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      if (
        !t.title.toLowerCase().includes(q) &&
        !t.code.toLowerCase().includes(q) &&
        !t.body.toLowerCase().includes(q)
      )
        return false;
    }
    return true;
  });

  // Group filtered list by category so the cards render with section
  // headers (Joining / Trial / Exit / etc.) — much easier to scan
  // than one flat list of 9 templates.
  const grouped = filtered.reduce<Record<string, Template[]>>((acc, t) => {
    acc[t.category] = acc[t.category] || [];
    acc[t.category].push(t);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <PageHeader
        title="📝 HR Templates"
        subtitle="Reusable messages for onboarding, trials, resignations, cold outreach, and more. Edit once — use everywhere. Placeholders like {{employee.name}} get replaced with real data when you send."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFilter("all")}
            className={`text-xs rounded-full border px-3 py-1.5 transition ${
              filter === "all"
                ? "bg-indigo-500 text-white border-indigo-500"
                : "border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            All ({templates.length})
          </button>
          {meta.categories.map((cat) => {
            const count = templates.filter((t) => t.category === cat).length;
            // Show every category — even empty ones — so admins can see
            // the category exists and click in to add the first template.
            // Empty chips render slightly dimmer to keep the row scannable.
            const isEmpty = count === 0;
            return (
              <button
                key={cat}
                onClick={() => setFilter(cat)}
                className={`text-xs rounded-full border px-3 py-1.5 transition ${
                  filter === cat
                    ? "bg-indigo-500 text-white border-indigo-500"
                    : `border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        isEmpty ? "opacity-60" : ""
                      }`
                }`}
              >
                {labelFor(cat)} ({count})
              </button>
            );
          })}
        </div>
        <Link
          href="/admin/templates/new"
          className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 whitespace-nowrap"
        >
          + New template
        </Link>
      </div>

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search templates by title, code, or body text…"
        className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm"
      />

      {err && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {err}
        </div>
      )}

      {/* Drag-drop hint + save indicator. Persists order globally —
          the same drag works from any filter view because sort_order
          is a single column, not per-category. */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">
          💡 Drag any card by its <span className="font-mono text-slate-600 dark:text-slate-300">⋮⋮</span> handle to reorder. Order is shared across all categories.
        </span>
        {reorderBusy ? (
          <span className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-2 py-0.5 text-amber-700 dark:text-amber-300">
            Saving order…
          </span>
        ) : reorderHint ? (
          <span className="rounded-md border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
            {reorderHint}
          </span>
        ) : null}
      </div>

      {listLoading ? (
        <div className="text-sm text-slate-500">Loading templates…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/50 dark:bg-slate-800/30 p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          {templates.length === 0
            ? "No templates yet — click + New template to add one."
            : `No templates match your filter.`}
        </div>
      ) : (
        <div className="space-y-5">
          {Object.entries(grouped).map(([category, items]) => (
            <div key={category}>
              <div className="mb-2 flex items-center gap-2">
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider rounded-full border px-2 py-0.5 ${toneFor(category)}`}
                >
                  {labelFor(category)}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {items.length} template{items.length === 1 ? "" : "s"}
                </span>
              </div>
              {/* Compact vertical list — title-only rows. Click any row
                  to open its editor; grab the ⋮⋮ handle and drag to
                  reorder. Same drag-drop persistence as before, just
                  a denser presentation. */}
              <ul className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                {items.map((t, idx) => {
                  const isDragging = dragId === t.id;
                  const isDragOver = overId === t.id && dragId !== null && dragId !== t.id;
                  return (
                    <li
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/template-id", String(t.id));
                        setDragId(t.id);
                      }}
                      onDragOver={(e) => {
                        // dragover MUST preventDefault or onDrop never fires.
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (overId !== t.id) setOverId(t.id);
                      }}
                      onDragLeave={() => {
                        if (overId === t.id) setOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const sourceId =
                          dragId ??
                          Number(e.dataTransfer.getData("text/template-id")) ??
                          0;
                        setOverId(null);
                        setDragId(null);
                        if (sourceId && sourceId !== t.id) {
                          moveTemplate(sourceId, t.id);
                        }
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverId(null);
                      }}
                      className={`group flex items-center gap-2 px-3 py-2.5 transition ${
                        idx === 0 ? "" : "border-t border-slate-100 dark:border-slate-700/60"
                      } ${
                        t.active ? "" : "opacity-60"
                      } ${
                        isDragging ? "opacity-40 bg-slate-50 dark:bg-slate-700/40" : ""
                      } ${
                        isDragOver
                          ? "bg-indigo-50 dark:bg-indigo-950/30 ring-2 ring-inset ring-indigo-400/60"
                          : "hover:bg-slate-50 dark:hover:bg-slate-700/30"
                      }`}
                      title="Drag to reorder · click to open"
                    >
                      {/* Drag handle — the whole row is the drag source
                          (HTML5 limitation), but the visible handle
                          anchors the affordance. */}
                      <span
                        className="text-slate-300 dark:text-slate-600 cursor-grab active:cursor-grabbing select-none text-base leading-none px-1"
                        aria-hidden
                      >
                        ⋮⋮
                      </span>

                      <Link
                        href={`/admin/templates/${t.id}`}
                        draggable={false}
                        className="flex flex-1 items-center gap-2 min-w-0"
                      >
                        <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                          {t.title}
                        </span>
                        {t.channel !== "any" && (
                          <span className="hidden sm:inline-block text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                            {t.channel}
                          </span>
                        )}
                        {!t.active && (
                          <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 rounded-full px-2 py-0.5 whitespace-nowrap shrink-0">
                            Off
                          </span>
                        )}
                      </Link>

                      {/* Right-side meta + delete button. Code + updated
                          date stay visible always (small/subtle), Delete
                          only shows on hover. */}
                      <span className="hidden md:inline text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                        {t.code}
                      </span>
                      <span className="hidden lg:inline text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                        {new Date(t.updated_at).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void remove(t);
                        }}
                        className="opacity-0 group-hover:opacity-100 transition rounded-md px-2 py-1 text-[11px] text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 shrink-0"
                        title="Delete this template"
                      >
                        Delete
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

    </div>
  );
}
