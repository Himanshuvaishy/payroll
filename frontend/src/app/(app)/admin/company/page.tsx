"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatIndianDate } from "@/lib/dates";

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
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Editable copy of the profile (kept in sync with `data` while not editing)
  const [draft, setDraft] = useState<Partial<CompanyProfile>>({});

  async function load() {
    setErr(null);
    try {
      const r = await api<{ data: CompanyProfile }>("/company");
      setData(r.data);
      setDraft(r.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load company");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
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
    return (
      <div className="text-sm text-slate-600 dark:text-slate-400">
        {err ? err : "Loading company profile…"}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            Company profile
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Basic details, tax IDs, and shift cutoffs used across the platform.
          </p>
        </div>
        {isAdmin && !editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setInfo(null);
              setErr(null);
            }}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400"
          >
            Edit
          </button>
        )}
      </div>

      {info && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {info}
        </div>
      )}
      {err && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      <form onSubmit={save} className="space-y-6">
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
            label="🍳 Kitchen AM — work start"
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
            label="🍳 Kitchen AM — late after"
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
            label="🍳 Kitchen PM — work start"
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
            label="🍳 Kitchen PM — late after"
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
            label="💻 Tech — work start"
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
            label="💻 Tech — late after"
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
            label="⚙️ Ops — work start"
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
            label="⚙️ Ops — late after"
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
        </Section>

        {editing && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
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
              className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
          </div>
        )}
      </form>

      <div className="text-[11px] text-slate-500">
        Created on {formatIndianDate(data.inserted_at)}.{" "}
        <Link href="/dashboard" className="text-indigo-600 dark:text-indigo-400 hover:underline">
          ← Back to dashboard
        </Link>
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none";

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
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">{subtitle}</p>}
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
      <dd className="sm:col-span-2 text-sm text-slate-800 dark:text-slate-200">
        {editing && input ? input : <span className="font-medium">{value}</span>}
        {hint && <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>}
      </dd>
    </div>
  );
}
