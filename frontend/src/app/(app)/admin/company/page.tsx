"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { SkeletonRows } from "@/components/ui/skeleton";

type CompanyProfile = {
  id: number;
  name: string;
  slug: string;
  pan: string | null;
  gstin: string | null;
  country: string;
  currency: string;
  work_start_time: string;
  late_after_time: string;
  morning_start_time: string;
  morning_late_after_time: string;
  evening_start_time: string;
  evening_late_after_time: string;
  tech_start_time: string;
  tech_late_after_time: string;
  ops_start_time: string;
  ops_late_after_time: string;
  inserted_at: string;
};

export default function CompanyProfilePage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [data, setData] = useState<CompanyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Editable copy of the profile (kept in sync with `data` while not editing)
  const [draft, setDraft] = useState<Partial<CompanyProfile>>({});

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      const r = await api<{ data: CompanyProfile }>("/company");
      setData(r.data);
      setDraft(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load company");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    // Block save if any shift's late-after is earlier than its work
    // start (computed below as `hasShiftError`; re-checked here so a
    // keyboard submit can't slip past the disabled button).
    const badShift = SHIFT_CUTOFF_PAIRS.find(({ start, late }) => {
      const s = (draft[start] as string | undefined) ?? "";
      const l = (draft[late] as string | undefined) ?? "";
      return s !== "" && l !== "" && l < s;
    });
    if (badShift) {
      setErr(
        `${badShift.label}: "late after" must be at or after "work start".`,
      );
      return;
    }
    setSaving(true);
    setErr(null);
    setInfo(null);
    try {
      const r = await api<{ data: CompanyProfile }>("/company", {
        method: "PATCH",
        body: draft,
      });
      setData(r.data);
      setDraft(r.data);
      setEditing(false);
      setInfo("Saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    if (loading) {
      return (
        <div className="space-y-4">
          <SkeletonRows rows={8} />
        </div>
      );
    }
    return (
      <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
        {err ?? "Could not load company."}
      </div>
    );
  }

  // Light client-side guard for the shift cutoffs: each shift's
  // "late after" must be >= its "work start" (mirrors the start/end
  // check in the shifts editor). HH:MM strings compare correctly as
  // plain strings. Only enforced while editing; an empty field is
  // skipped so a half-filled draft doesn't block. Save is disabled
  // and an inline note lists the offending shift(s).
  const invalidShifts = editing
    ? SHIFT_CUTOFF_PAIRS.filter(({ start, late }) => {
        const s = (draft[start] as string | undefined) ?? "";
        const l = (draft[late] as string | undefined) ?? "";
        return s !== "" && l !== "" && l < s;
      }).map((p) => p.label)
    : [];
  const hasShiftError = invalidShifts.length > 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Company profile"
        subtitle="Basic details, tax IDs, and shift cutoffs used across the platform."
      />
      <div className="flex flex-wrap items-end justify-end gap-3">
        {isAdmin && !editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setInfo(null);
              setErr(null);
            }}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500"
          >
            Edit
          </button>
        )}
      </div>

      {info && (
        <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="h-3.5 w-3.5" strokeWidth={2} />
          {info}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <form onSubmit={save} className="space-y-4">
        {/* Identity */}
        <Section title="Identity">
          <Row
            label="Company name"
            value={data.name}
            editing={editing}
            input={
              <input
                value={draft.name ?? ""}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={inputCls}
                required
              />
            }
          />
          <Row label="URL slug" value={data.slug} hint="Used in invites — not editable." />
          <Row
            label="Country"
            value={data.country}
            editing={editing}
            input={
              <input
                value={draft.country ?? ""}
                onChange={(e) => setDraft({ ...draft, country: e.target.value })}
                className={inputCls}
                placeholder="IN"
                maxLength={2}
              />
            }
          />
          <Row
            label="Currency"
            value={data.currency}
            editing={editing}
            input={
              <input
                value={draft.currency ?? ""}
                onChange={(e) => setDraft({ ...draft, currency: e.target.value })}
                className={inputCls}
                placeholder="INR"
                maxLength={3}
              />
            }
          />
        </Section>

        {/* Tax IDs */}
        <Section title="Tax & compliance">
          <Row
            label="PAN"
            value={data.pan || "—"}
            editing={editing}
            input={
              <input
                value={draft.pan ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, pan: e.target.value.toUpperCase() })
                }
                className={inputCls}
                placeholder="AAAAA0000A"
                maxLength={10}
              />
            }
          />
          <Row
            label="GSTIN"
            value={data.gstin || "—"}
            editing={editing}
            input={
              <input
                value={draft.gstin ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, gstin: e.target.value.toUpperCase() })
                }
                className={inputCls}
                placeholder="22AAAAA0000A1Z5"
                maxLength={15}
              />
            }
          />
        </Section>

        {/* Shift cutoffs */}
        <Section
          title="Shift cutoffs (IST)"
          subtitle="Times use 24-hour format. Late marks fire when a check-in is after the cutoff."
        >
          {/* Kitchen AM */}
          <Row
            label="Kitchen AM — work start"
            value={data.morning_start_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.morning_start_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, morning_start_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />
          <Row
            label="Kitchen AM — late after"
            value={data.morning_late_after_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.morning_late_after_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, morning_late_after_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />

          {/* Kitchen PM */}
          <Row
            label="Kitchen PM — work start"
            value={data.evening_start_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.evening_start_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, evening_start_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />
          <Row
            label="Kitchen PM — late after"
            value={data.evening_late_after_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.evening_late_after_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, evening_late_after_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />

          {/* Tech */}
          <Row
            label="Tech — work start"
            value={data.tech_start_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.tech_start_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, tech_start_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />
          <Row
            label="Tech — late after"
            value={data.tech_late_after_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.tech_late_after_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, tech_late_after_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />

          {/* Ops */}
          <Row
            label="Ops — work start"
            value={data.ops_start_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.ops_start_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, ops_start_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />
          <Row
            label="Ops — late after"
            value={data.ops_late_after_time}
            editing={editing}
            input={
              <input
                type="time"
                value={draft.ops_late_after_time ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, ops_late_after_time: e.target.value })
                }
                className={inputCls}
              />
            }
          />

          {hasShiftError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {invalidShifts.join(", ")}: “late after” must be at or after
              “work start”. Fix the highlighted shift{invalidShifts.length === 1 ? "" : "s"} to save.
            </div>
          )}
        </Section>

        {editing && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving || hasShiftError}
              title={
                hasShiftError
                  ? "Fix the shift cutoff times before saving."
                  : undefined
              }
              className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft(data);
                setErr(null);
                setInfo(null);
              }}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        )}
      </form>

      <div className="flex items-center gap-1.5 text-xs text-slate-500">
        Created on {formatIndianDate(data.inserted_at)}.
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} /> Back to dashboard
        </Link>
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none";

// The four shift cutoff pairs (work start ↔ late after) validated
// before save — "late after" must be at or after "work start".
const SHIFT_CUTOFF_PAIRS: {
  label: string;
  start: keyof CompanyProfile;
  late: keyof CompanyProfile;
}[] = [
  { label: "Kitchen AM", start: "morning_start_time", late: "morning_late_after_time" },
  { label: "Kitchen PM", start: "evening_start_time", late: "evening_late_after_time" },
  { label: "Tech", start: "tech_start_time", late: "tech_late_after_time" },
  { label: "Ops", start: "ops_start_time", late: "ops_late_after_time" },
];

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="mb-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      <dl className="space-y-3">{children}</dl>
    </section>
  );
}

function Row({
  label,
  value,
  editing,
  input,
  hint,
}: {
  label: string;
  value: string | number;
  editing?: boolean;
  input?: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-4 sm:items-center">
      <dt className="text-xs text-slate-500 sm:col-span-1">{label}</dt>
      <dd className="sm:col-span-2 text-[13px] text-slate-800 dark:text-slate-200">
        {editing && input ? input : <span className="font-medium">{value}</span>}
        {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
      </dd>
    </div>
  );
}
