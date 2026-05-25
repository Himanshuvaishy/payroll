"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

type LeaveType = {
  id: number;
  name: string;
  code: string;
  annual_quota: string | null;
  monthly_quota: string | null;
  carry_forward_kind: "none" | "monthly" | "year_end";
  description: string | null;
  max_consecutive_days: number | null;
  min_consecutive_days: number | null;
  min_notice_hours: number | null;
  min_notice_days: number | null;
  requires_medical_cert_after_days: number | null;
  probation_allowed_days: string | null;
  accrual_per_n_working_days: number | null;
  active: boolean;
};

const CARRY_OPTIONS: { value: LeaveType["carry_forward_kind"]; label: string }[] = [
  { value: "none", label: "None — no carry forward" },
  { value: "monthly", label: "Monthly — unused lapses each month" },
  { value: "year_end", label: "Year-end — carries until 31 Dec, then lapses" },
];

export default function AdminLeavePolicyPage() {
  const { loading: authLoading, me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const [types, setTypes] = useState<LeaveType[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<LeaveType | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await api<{ data: LeaveType[] }>(
        "/leave/types?include_archived=true",
      );
      setTypes(res.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (authLoading) return <div className="p-6 text-sm text-slate-500">Loading…</div>;
  if (!isAdmin) {
    return (
      <div className="p-6">
        <PageHeader title="Leave policy" subtitle="Only admins can manage this." />
      </div>
    );
  }

  const active = types.filter((t) => t.active);
  const archived = types.filter((t) => !t.active);

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Leave policy"
        subtitle="Define what leave types your team can apply for, and the rules around each. Employees see the read-only version at /leave-policy."
      />

      {err && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err}
        </div>
      )}

      {loading && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-8 text-center text-sm text-slate-500">
          Loading…
        </div>
      )}

      {!loading && (
        <>
          <SectionHeader
            title="Active types"
            sub={`${active.length} type(s) — employees can apply for these.`}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {active.map((t) => (
              <TypeCard key={t.id} type={t} onEdit={() => setEditing(t)} />
            ))}
          </div>

          {archived.length > 0 && (
            <>
              <SectionHeader
                title="Archived"
                sub={`${archived.length} type(s). Hidden from the apply-leave dropdown but historical leave requests still resolve correctly.`}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {archived.map((t) => (
                  <TypeCard key={t.id} type={t} onEdit={() => setEditing(t)} dim />
                ))}
              </div>
            </>
          )}
        </>
      )}

      {editing && (
        <EditModal
          type={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function SectionHeader({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mt-2">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {title}
      </h2>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sub}</p>
    </div>
  );
}

function TypeCard({
  type,
  onEdit,
  dim = false,
}: {
  type: LeaveType;
  onEdit: () => void;
  dim?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border ${dim ? "border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/50 opacity-70" : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"} p-4`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {type.name}
            </span>
            <span className="rounded-full bg-slate-100 dark:bg-slate-700/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              {type.code}
            </span>
            {!type.active && (
              <span className="rounded-full bg-rose-100 dark:bg-rose-900/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                archived
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {type.annual_quota ? `${type.annual_quota} days / year` : "no quota set"}
            {" · "}
            {type.carry_forward_kind === "monthly" && "monthly lapse"}
            {type.carry_forward_kind === "year_end" && "year-end lapse"}
            {type.carry_forward_kind === "none" && "no carry-forward"}
          </div>
        </div>
        <button
          type="button"
          onClick={onEdit}
          className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          Edit
        </button>
      </div>

      {type.description && (
        <p className="mt-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          {type.description}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
        {type.max_consecutive_days != null && (
          <Chip>Max {type.max_consecutive_days} consecutive</Chip>
        )}
        {type.min_consecutive_days != null && (
          <Chip>Min {type.min_consecutive_days} consecutive</Chip>
        )}
        {type.min_notice_hours != null && (
          <Chip>{type.min_notice_hours}h notice</Chip>
        )}
        {type.min_notice_days != null && (
          <Chip>{type.min_notice_days}d notice</Chip>
        )}
        {type.requires_medical_cert_after_days != null && (
          <Chip>Med cert ≥{type.requires_medical_cert_after_days}d</Chip>
        )}
        {type.accrual_per_n_working_days != null && (
          <Chip>Accrual 1/{type.accrual_per_n_working_days}</Chip>
        )}
        {type.probation_allowed_days != null && (
          <Chip>Probation: {type.probation_allowed_days}d</Chip>
        )}
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-slate-100 dark:bg-slate-700/60 px-2 py-0.5 font-medium text-slate-700 dark:text-slate-200">
      {children}
    </span>
  );
}

function EditModal({
  type,
  onClose,
  onSaved,
}: {
  type: LeaveType;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<LeaveType>(type);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const update = <K extends keyof LeaveType>(k: K, v: LeaveType[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      await api(`/leave/types/${form.id}`, {
        method: "PATCH",
        body: {
          name: form.name,
          annual_quota: form.annual_quota || null,
          monthly_quota: form.monthly_quota || null,
          carry_forward_kind: form.carry_forward_kind,
          description: form.description || null,
          max_consecutive_days: form.max_consecutive_days || null,
          min_consecutive_days: form.min_consecutive_days || null,
          min_notice_hours: form.min_notice_hours == null ? null : Number(form.min_notice_hours),
          min_notice_days: form.min_notice_days == null ? null : Number(form.min_notice_days),
          requires_medical_cert_after_days:
            form.requires_medical_cert_after_days || null,
          probation_allowed_days: form.probation_allowed_days || "0",
          accrual_per_n_working_days: form.accrual_per_n_working_days || null,
          active: form.active,
        },
      });
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-800 shadow-2xl border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-5 py-3 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Edit {form.name}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Code: {form.code} — not editable
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-700 text-lg" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="p-5 space-y-3">
          <Field label="Name">
            <input
              value={form.name}
              onChange={(e) => update("name", e.target.value)}
              className={fieldClass}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Annual quota (days)">
              <input
                type="number"
                step="0.5"
                value={form.annual_quota ?? ""}
                onChange={(e) => update("annual_quota", e.target.value)}
                className={fieldClass}
              />
            </Field>
            <Field label="Probation allowance (days)">
              <input
                type="number"
                step="0.5"
                value={form.probation_allowed_days ?? "0"}
                onChange={(e) => update("probation_allowed_days", e.target.value)}
                className={fieldClass}
              />
            </Field>
          </div>

          <Field label="Carry forward">
            <select
              value={form.carry_forward_kind}
              onChange={(e) =>
                update("carry_forward_kind", e.target.value as LeaveType["carry_forward_kind"])
              }
              className={fieldClass}
            >
              {CARRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Min consecutive days">
              <input
                type="number"
                value={form.min_consecutive_days ?? ""}
                onChange={(e) => update("min_consecutive_days", e.target.value ? Number(e.target.value) : null)}
                className={fieldClass}
              />
            </Field>
            <Field label="Max consecutive days">
              <input
                type="number"
                value={form.max_consecutive_days ?? ""}
                onChange={(e) => update("max_consecutive_days", e.target.value ? Number(e.target.value) : null)}
                className={fieldClass}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Notice — hours">
              <input
                type="number"
                value={form.min_notice_hours ?? ""}
                onChange={(e) => update("min_notice_hours", e.target.value ? Number(e.target.value) : null)}
                className={fieldClass}
              />
            </Field>
            <Field label="Notice — days">
              <input
                type="number"
                value={form.min_notice_days ?? ""}
                onChange={(e) => update("min_notice_days", e.target.value ? Number(e.target.value) : null)}
                className={fieldClass}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Medical cert after (days)">
              <input
                type="number"
                value={form.requires_medical_cert_after_days ?? ""}
                onChange={(e) =>
                  update("requires_medical_cert_after_days", e.target.value ? Number(e.target.value) : null)
                }
                className={fieldClass}
              />
            </Field>
            <Field label="Accrual per N worked days">
              <input
                type="number"
                value={form.accrual_per_n_working_days ?? ""}
                onChange={(e) =>
                  update("accrual_per_n_working_days", e.target.value ? Number(e.target.value) : null)
                }
                className={fieldClass}
              />
            </Field>
          </div>

          <Field label="Description (shown to employees)">
            <textarea
              rows={4}
              value={form.description ?? ""}
              onChange={(e) => update("description", e.target.value)}
              className={fieldClass}
              placeholder="Plain-English explanation that appears on the employee /leave-policy page."
            />
          </Field>

          <label className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => update("active", e.target.checked)}
              className="h-4 w-4"
            />
            <span className="text-sm text-slate-700 dark:text-slate-300">
              Active — show in apply-leave dropdown
            </span>
          </label>

          {err && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {err}
            </div>
          )}
        </div>

        <div className="sticky bottom-0 bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 px-5 py-3 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-600 px-4 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

const fieldClass =
  "w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}
