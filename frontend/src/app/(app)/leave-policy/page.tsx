"use client";

import { useEffect, useState } from "react";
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

type Balance = {
  leave_type_id: number;
  code: string;
  name: string;
  annual_quota: string;
  used: string;
  remaining: string;
};

type Probation = {
  on_probation: boolean;
  end_date: string;
  days_remaining: number;
} | null;

type Policy = {
  leave_types: LeaveType[];
  probation: Probation;
  balances: Balance[];
  year: number;
};

// Maps DB carry-forward kind to plain-English copy. Shown in the
// "Rules" chips so kitchen staff don't have to learn the enum.
const CARRY_LABEL: Record<LeaveType["carry_forward_kind"], string> = {
  none: "No carry forward",
  monthly: "Lapses monthly",
  year_end: "Carries to year-end, then lapses",
};

// Per-type icon / colour to give the cards visual identity. Falls
// back to slate for any type code we haven't styled explicitly.
const TYPE_TONE: Record<string, { tile: string; pill: string; emoji: string }> = {
  CL: {
    tile: "border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30",
    pill: "bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200",
    emoji: "📌",
  },
  SL: {
    tile: "border-rose-200 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30",
    pill: "bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200",
    emoji: "🤒",
  },
  EL: {
    tile: "border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/30",
    pill: "bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200",
    emoji: "✈️",
  },
};

const FALLBACK_TONE = {
  tile: "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800",
  pill: "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300",
  emoji: "🗓️",
};

export default function LeavePolicyPage() {
  const { loading: authLoading } = useAuth();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await api<{ data: Policy }>("/leave/policy/me");
        if (!cancelled) setPolicy(res.data);
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : "Could not load policy");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (authLoading || loading) {
    return (
      <div className="p-6">
        <PageHeader title="Leave policy" subtitle="Loading…" />
      </div>
    );
  }

  if (err || !policy) {
    return (
      <div className="p-6">
        <PageHeader title="Leave policy" />
        <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {err || "Policy not available."}
        </div>
      </div>
    );
  }

  // Balance lookup by leave_type_id for the per-card display.
  const balanceFor = (id: number) =>
    policy.balances.find((b) => b.leave_type_id === id);

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <PageHeader
        title="Leave policy"
        subtitle={`Calendar year ${policy.year}. Same policy as the HR document — visible in the app so you don't have to dig through WhatsApp.`}
      />

      {/* Probation banner — shown only if the employee is currently
          on probation, with the day countdown so they know when EL
          accrual kicks in. */}
      {policy.probation?.on_probation && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3">
          <div className="flex items-start gap-3">
            <span className="text-xl" aria-hidden>⏳</span>
            <div>
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                You're on probation
              </div>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300/90">
                Confirmation expected on{" "}
                <span className="font-medium">{policy.probation.end_date}</span>
                {" "}({policy.probation.days_remaining} days to go). Until then: 1 CL + 1 SL allowed; Earned Leave doesn't accrue yet.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Leave types grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {policy.leave_types.map((t) => {
          const tone = TYPE_TONE[t.code] ?? FALLBACK_TONE;
          const bal = balanceFor(t.id);

          return (
            <div
              key={t.id}
              className={`rounded-2xl border ${tone.tile} p-4`}
            >
              {/* Header row: emoji + name + code chip */}
              <div className="flex items-center gap-2">
                <span className="text-2xl" aria-hidden>{tone.emoji}</span>
                <div className="min-w-0">
                  <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {t.name}
                  </div>
                  <div className={`mt-0.5 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tone.pill}`}>
                    {t.code} · {t.annual_quota || "—"} days / year
                  </div>
                </div>
              </div>

              {/* Balance — Phase 1 naïve: annual_quota − approved/pending this year */}
              {bal && (
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-white/70 dark:bg-slate-900/40 p-2.5">
                  <MiniStat label="Used" value={bal.used} />
                  <MiniStat label="Left" value={bal.remaining} highlight />
                  <MiniStat label="Total" value={bal.annual_quota} />
                </div>
              )}

              {/* Description — the plain-English explanation from the
                  HR policy. Wraps freely. */}
              {t.description && (
                <p className="mt-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {t.description}
                </p>
              )}

              {/* Rule chips — only show the ones that apply. Keeps
                  cards visually consistent across types with very
                  different rule sets. */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                <RulePill label={CARRY_LABEL[t.carry_forward_kind]} />
                {t.max_consecutive_days != null && (
                  <RulePill label={`Max ${t.max_consecutive_days} consecutive`} />
                )}
                {t.min_consecutive_days != null && (
                  <RulePill label={`Min ${t.min_consecutive_days} consecutive`} />
                )}
                {t.min_notice_days != null && (
                  <RulePill label={`Apply ${t.min_notice_days}+ days in advance`} />
                )}
                {t.min_notice_hours != null && (
                  <RulePill label={`Apply ${t.min_notice_hours}+ hours in advance`} />
                )}
                {t.requires_medical_cert_after_days != null && (
                  <RulePill label={`Medical cert for ${t.requires_medical_cert_after_days}+ days`} />
                )}
                {t.accrual_per_n_working_days != null && (
                  <RulePill label={`Accrues 1/${t.accrual_per_n_working_days} worked days`} />
                )}
                {t.probation_allowed_days != null && Number(t.probation_allowed_days) === 0 && (
                  <RulePill label="Not available on probation" tone="warn" />
                )}
                {t.probation_allowed_days != null && Number(t.probation_allowed_days) > 0 && (
                  <RulePill label={`Probation: ${t.probation_allowed_days} day(s)`} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* General conditions section — translates the policy's section 6
          into a quick-scan tile. Keeps the page from feeling like
          just a list of type cards. */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
        <h2 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          General conditions
        </h2>
        <ul className="mt-2 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
          <li>• Operational needs always come first when leave is approved.</li>
          <li>• Unapproved absence = Loss of Pay (LOP). May lead to disciplinary action.</li>
          <li>• Approval is communicated within 24 hours.</li>
          <li>• 3 national holidays (Republic Day, Independence Day, Gandhi Jayanti) are paid. Comp Off granted if you work them, claimable within 30 days.</li>
          <li>• 4 festival holidays (Holi, Diwali, Eid-ul-Fitr, Christmas) — Comp Off may apply based on operations.</li>
          <li>• Management may revise this policy with 15 days' written notice.</li>
        </ul>
      </div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  // value comes as "6.00" / "0.50" from Decimal serialisation — drop
  // trailing zeros so the tile reads "6" / "0.5" instead of "6.00".
  const display = formatDecimal(value);
  return (
    <div className="text-center">
      <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </div>
      <div
        className={
          highlight
            ? "mt-0.5 text-base font-bold text-emerald-700 dark:text-emerald-300"
            : "mt-0.5 text-base font-semibold text-slate-800 dark:text-slate-200"
        }
      >
        {display}
      </div>
    </div>
  );
}

function RulePill({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "warn";
}) {
  const classes =
    tone === "warn"
      ? "bg-rose-100 dark:bg-rose-900/40 text-rose-800 dark:text-rose-200"
      : "bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${classes}`}>
      {label}
    </span>
  );
}

function formatDecimal(s: string | null | undefined): string {
  if (s == null) return "—";
  const n = Number(s);
  if (Number.isNaN(n)) return s;
  // Drop trailing .00, keep .5 etc.
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(2)));
}
