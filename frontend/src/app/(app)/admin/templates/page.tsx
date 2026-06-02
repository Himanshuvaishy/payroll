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

import { useEffect, useState } from "react";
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

type Meta = {
  categories: string[];
  channels: string[];
};

const CATEGORY_LABEL: Record<string, string> = {
  joining: "Joining",
  trial: "Trial",
  exit: "Exit / Relieving",
  outreach: "Cold Outreach",
  candidate: "Candidate",
  other: "Other",
};

const CATEGORY_TONE: Record<string, string> = {
  joining: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  trial: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  exit: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  outreach: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  candidate: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  other: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
};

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
            if (count === 0) return null;
            return (
              <button
                key={cat}
                onClick={() => setFilter(cat)}
                className={`text-xs rounded-full border px-3 py-1.5 transition ${
                  filter === cat
                    ? "bg-indigo-500 text-white border-indigo-500"
                    : "border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {CATEGORY_LABEL[cat] || cat} ({count})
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
                  className={`text-[10px] font-bold uppercase tracking-wider rounded-full border px-2 py-0.5 ${CATEGORY_TONE[category] || CATEGORY_TONE.other}`}
                >
                  {CATEGORY_LABEL[category] || category}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {items.length} template{items.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((t) => (
                  <Link
                    key={t.id}
                    href={`/admin/templates/${t.id}`}
                    className={`rounded-xl border bg-white dark:bg-slate-800 p-4 hover:border-indigo-400 dark:hover:border-indigo-500 transition group ${
                      t.active
                        ? "border-slate-200 dark:border-slate-700"
                        : "border-slate-200 dark:border-slate-700 opacity-60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
                        {t.title}
                      </h3>
                      {!t.active && (
                        <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 rounded-full px-2 py-0.5 whitespace-nowrap">
                          Off
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mb-2">
                      {t.code}
                      {t.channel !== "any" && (
                        <> · {t.channel.toUpperCase()}</>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 whitespace-pre-line">
                      {t.body.length > 220
                        ? t.body.slice(0, 220) + "…"
                        : t.body}
                    </p>
                    <div className="mt-3 flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        Updated{" "}
                        {new Date(t.updated_at).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void remove(t);
                        }}
                        className="text-rose-500 dark:text-rose-400 hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 p-4 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
        <div className="font-semibold text-slate-700 dark:text-slate-300">
          Available merge fields
        </div>
        <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px]">
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.name}}`}</span>{" "}
            — full name
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.first_name}}`}</span>{" "}
            — first word of name
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.date_of_joining}}`}</span>{" "}
            — e.g. 2026-06-02
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.shift_name}}`}</span>{" "}
            — e.g. Morning (7 AM – 4 PM)
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.designation}}`}</span>{" "}
            — job title
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{employee.department}}`}</span>{" "}
            — team name
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{company.name}}`}</span>{" "}
            — e.g. The Salad House
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{today}}`}</span>{" "}
            — today's date
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{hr.name}}`}</span>{" "}
            — who's sending (e.g. Om)
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{position}}`}</span>{" "}
            — role title (for outreach / candidates)
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{candidate.name}}`}</span>,{" "}
            <span className="text-indigo-600 dark:text-indigo-400">{`{{candidate.first_name}}`}</span>
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{trial.date}}`}</span>,{" "}
            <span className="text-indigo-600 dark:text-indigo-400">{`{{trial.reporting_time}}`}</span>
          </div>
          <div>
            <span className="text-indigo-600 dark:text-indigo-400">{`{{trial.start_time}}`}</span>,{" "}
            <span className="text-indigo-600 dark:text-indigo-400">{`{{trial.plating_time}}`}</span>
          </div>
        </div>
        <div className="mt-2 text-[10px] italic text-slate-500">
          Tip: <code>employee.*</code> fields come from the employee row.{" "}
          <code>candidate.*</code>, <code>trial.*</code>, <code>position</code>{" "}
          are filled in by you at send time (Phase 2).
        </div>
      </div>
    </div>
  );
}
