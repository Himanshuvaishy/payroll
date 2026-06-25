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
import { GripVertical, Plus, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";
import { useDialog } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

type Template = {
  id: number;
  code: string;
  title: string;
  // Two-level hierarchy: team is the top-level bucket
  // (kitchen_team / tech / custom), category is the sub-bucket
  // within (joining / trial / exit / outreach / candidate /
  // verification / other / custom). Added 2026-06-04.
  team: string;
  category: string;
  body: string;
  channel: string;
  active: boolean;
  sort_order: number;
  inserted_at: string;
  updated_at: string;
};

type Meta = {
  teams: string[];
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

export default function TemplatesPage() {
  const { me, loading } = useAuth();
  const { confirm } = useDialog();
  const router = useRouter();
  const canManage =
    me?.role === "owner" || me?.role === "admin" || me?.role === "hr";

  const [templates, setTemplates] = useState<Template[]>([]);
  const [meta, setMeta] = useState<Meta>({ teams: [], categories: [], channels: [] });
  // Two-level filter state. `teamFilter` is the top-level bucket
  // (kitchen_team / tech / "all"). `filter` is the sub-category
  // within (joining / trial / etc. / "all"). When teamFilter
  // changes we reset the sub-filter to "all" so the admin always
  // sees the full slice of the team they just clicked into.
  const [teamFilter, setTeamFilter] = useState<string>("all");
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
      !(await confirm({
        title: `Delete "${t.title}"?`,
        body: "This template will no longer be available for use.",
        tone: "danger",
      }))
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
      <div className="space-y-3">
        <SkeletonRows rows={8} />
      </div>
    );
  }

  const filtered = templates.filter((t) => {
    if (teamFilter !== "all" && t.team !== teamFilter) return false;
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

  return (
    <div className="space-y-4">
      <PageHeader
        title="HR Templates"
        subtitle="Reusable messages for onboarding, trials, resignations, cold outreach, and more. Edit once — use everywhere. Placeholders like {{employee.name}} get replaced with real data when you send."
      />

      {/* Two-level filter UI. Top row: team chips (Kitchen Team /
          Tech / any custom). Bottom row: sub-category chips inside
          the SELECTED team. Both rows skip empty-count chips so we
          don't show "Candidate (0)" if the current team has none. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => {
              setTeamFilter("all");
              setFilter("all");
            }}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
              teamFilter === "all"
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            }`}
          >
            All ({templates.length})
          </button>
          {meta.teams
            .filter((team) => templates.some((t) => t.team === team))
            .map((team) => {
              const count = templates.filter((t) => t.team === team).length;
              const active = teamFilter === team;
              return (
                <button
                  key={team}
                  onClick={() => {
                    // Picking a new team resets the sub-cat filter so
                    // the admin always lands on the full team view first.
                    setTeamFilter(team);
                    setFilter("all");
                  }}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  {labelFor(team)} ({count})
                </button>
              );
            })}
        </div>
        <Link
          href="/admin/templates/new"
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
          New template
        </Link>
      </div>

      {/* Sub-category row — only shown when a single team is selected.
          Renders the categories actually IN USE within that team so
          the row never says "(0)". Click a chip to narrow further. */}
      {teamFilter !== "all" && (() => {
        const inTeam = templates.filter((t) => t.team === teamFilter);
        const subs = Array.from(new Set(inTeam.map((t) => t.category))).sort();
        if (subs.length <= 1) return null; // nothing useful to filter
        return (
          <div className="flex flex-wrap items-center gap-1.5 -mt-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {labelFor(teamFilter)}:
            </span>
            <button
              onClick={() => setFilter("all")}
              className={`rounded-md border px-2 py-0.5 text-xs font-medium transition ${
                filter === "all"
                  ? "border-indigo-600 bg-indigo-600 text-white"
                  : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              }`}
            >
              All ({inTeam.length})
            </button>
            {subs.map((cat) => {
              const count = inTeam.filter((t) => t.category === cat).length;
              return (
                <button
                  key={cat}
                  onClick={() => setFilter(cat)}
                  className={`rounded-md border px-2 py-0.5 text-xs font-medium transition ${
                    filter === cat
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  }`}
                >
                  {labelFor(cat)} ({count})
                </button>
              );
            })}
          </div>
        );
      })()}

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          strokeWidth={2}
        />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search templates by title, code, or body text…"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-2 pl-8 pr-3 text-[13px] focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {/* Drag-drop hint + save indicator. Persists order globally —
          the same drag works from any filter view because sort_order
          is a single column, not per-category. */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 text-slate-500">
          <GripVertical className="h-3.5 w-3.5 text-slate-400" strokeWidth={2} />
          Drag any row by its handle to reorder. Order is shared across all categories.
        </span>
        {reorderBusy ? (
          <span className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 font-medium text-amber-700 dark:text-amber-300">
            Saving order…
          </span>
        ) : reorderHint ? (
          <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
            {reorderHint}
          </span>
        ) : null}
      </div>

      {listLoading ? (
        <SkeletonRows rows={8} />
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40 p-8 text-center text-[13px] text-slate-500">
          {templates.length === 0
            ? "No templates yet — click New template to add one."
            : `No templates match your filter.`}
        </div>
      ) : (
        /* One flat list — no per-category section headers. Templates
           render in their saved sort_order, so a drag-drop between
           any two rows works regardless of category. Each row keeps
           a small category badge so admin still sees what bucket
           each template is in. Filter chips at the top narrow the
           list when the admin only wants one category. */
        <ul className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {filtered.map((t, idx) => {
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
                className={`group flex items-center gap-2 px-3 py-2 transition ${
                  idx === 0 ? "" : "border-t border-slate-100 dark:border-slate-800/60"
                } ${
                  t.active ? "" : "opacity-60"
                } ${
                  isDragging ? "opacity-40 bg-slate-50 dark:bg-slate-800/40" : ""
                } ${
                  isDragOver
                    ? "bg-indigo-50 dark:bg-indigo-950/30 ring-2 ring-inset ring-indigo-400/60"
                    : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                }`}
                title="Drag to reorder · click to open"
              >
                {/* Drag handle */}
                <span
                  className="shrink-0 cursor-grab select-none px-0.5 text-slate-300 dark:text-slate-600 active:cursor-grabbing"
                  aria-hidden
                >
                  <GripVertical className="h-4 w-4" strokeWidth={2} />
                </span>

                {/* Team pill (top-level bucket) — click to filter the
                    list to that team. Sub-category pill sits right
                    after it for the within-team bucket. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTeamFilter(t.team);
                    setFilter("all");
                  }}
                  className="hidden shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 sm:inline-flex"
                  title={`Filter to ${labelFor(t.team)} templates`}
                >
                  {labelFor(t.team)}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTeamFilter(t.team);
                    setFilter(t.category);
                  }}
                  className="hidden shrink-0 rounded-md border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 md:inline-flex"
                  title={`Filter to ${labelFor(t.category)} inside ${labelFor(t.team)}`}
                >
                  {labelFor(t.category)}
                </button>

                <Link
                  href={`/admin/templates/${t.id}`}
                  draggable={false}
                  className="flex flex-1 items-center gap-2 min-w-0"
                >
                  <span className="truncate text-[13px] font-medium text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                    {t.title}
                  </span>
                  {/* Channel chip removed 2026-06-04 — it cluttered every
                      row with WHATSAPP / EMAIL when the channel is
                      internal routing info for HR, not something a
                      recipient cares about. Still visible on the edit
                      page's Channel dropdown if the admin needs it. */}
                  {!t.active && (
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      Off
                    </span>
                  )}
                </Link>

                {/* Right-side meta + delete on hover. Code stays
                    visible always (small/subtle), updated date on
                    larger screens, Delete only on hover. */}
                <span className="hidden shrink-0 font-mono text-xs text-slate-400 dark:text-slate-500 lg:inline">
                  {t.code}
                </span>
                <span className="hidden shrink-0 text-xs text-slate-400 dark:text-slate-500 xl:inline">
                  {new Date(t.updated_at).toLocaleDateString()}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void remove(t);
                  }}
                  className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-rose-600 opacity-0 transition hover:bg-rose-50 group-hover:opacity-100 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  title="Delete this template"
                >
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}

    </div>
  );
}
