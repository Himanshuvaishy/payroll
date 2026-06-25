"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X, MinusCircle, Sparkles, Banknote, type LucideIcon } from "lucide-react";
import { api, type Payslip, type Employee } from "@/lib/api";
import { PageHeader } from "@/components/page-header";
import { useModalA11y } from "@/components/ui/dialog";
import { SkeletonRows } from "@/components/ui/skeleton";

type Tab = "payslips" | "compensation";

type SalaryComponent = {
  code: string;
  label: string;
  kind: "earning" | "deduction";
  amount: string;
  taxable: boolean;
};

type SalaryStructure = {
  id: number;
  effective_from: string;
  ctc_annual: string;
  currency: string;
  components: SalaryComponent[];
};

const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function fyForDate(d: Date): string {
  // Indian FY: Apr 1 – Mar 31
  const fyStart = d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
  return `${fyStart}-${fyStart + 1}`;
}

function payslipFy(p: Payslip): string {
  const start = p.snapshot?.period_start || "";
  if (!start) return "—";
  return fyForDate(new Date(start));
}

function fmtMonth(p: Payslip): string {
  const start = p.snapshot?.period_start || "";
  if (!start) return "—";
  const d = new Date(start);
  return `${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
}

export default function MyPayPage() {
  const [tab, setTab] = useState<Tab>("payslips");
  const [items, setItems] = useState<Payslip[]>([]);
  // Track the payslips fetch so we can show a skeleton instead of
  // flashing the "No payslips" empty state before the list arrives.
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<Employee | null>(null);
  const [salary, setSalary] = useState<SalaryStructure | null>(null);
  const [activeSlip, setActiveSlip] = useState<Payslip | null>(null);
  const [fy, setFy] = useState<string>(fyForDate(new Date()));

  useEffect(() => {
    void api<{ data: Payslip[] }>("/payslips/me")
      .then((r) => setItems(r.data))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
    void api<{ data: Employee }>(`/employees/me`)
      .then((r) => {
        setMe(r.data);
        return api<{ data: SalaryStructure | null }>(`/employees/${r.data.id}/salary`);
      })
      .then((r) => setSalary(r?.data ?? null))
      .catch(() => setSalary(null));
  }, []);

  const fyOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((p) => set.add(payslipFy(p)));
    if (!set.size) set.add(fyForDate(new Date()));
    return Array.from(set).sort().reverse();
  }, [items]);

  const filteredSlips = useMemo(
    () =>
      items
        .filter((p) => payslipFy(p) === fy)
        .sort((a, b) => (b.snapshot?.period_start || "").localeCompare(a.snapshot?.period_start || "")),
    [items, fy]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Pay"
        subtitle="View your monthly payslips and your compensation breakdown."
      />

      {/* Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex gap-6 overflow-x-auto">
        <TabButton active={tab === "payslips"} onClick={() => setTab("payslips")}>
          Pay Slips
        </TabButton>
        <TabButton
          active={tab === "compensation"}
          onClick={() => setTab("compensation")}
        >
          Compensation
        </TabButton>
      </div>

      {tab === "payslips" && (
        <PaySlipsTab
          items={filteredSlips}
          loading={loading}
          fy={fy}
          fyOptions={fyOptions}
          onFy={setFy}
          designation={me?.designation?.title || me?.user?.name || "Employee"}
          activeSlip={activeSlip}
          onPick={setActiveSlip}
        />
      )}

      {tab === "compensation" && (
        <CompensationTab salary={salary} employeeName={me?.user?.name} />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`relative pb-3 text-[13px] font-medium transition whitespace-nowrap ${
        active ? "text-indigo-600 dark:text-indigo-400" : "text-slate-600 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
      }`}
    >
      {children}
      {active && (
        <span className="absolute -bottom-px left-0 right-0 h-0.5 rounded-t bg-indigo-600 dark:bg-indigo-400" />
      )}
    </button>
  );
}

// ============================================================
// Pay Slips Tab
// ============================================================

function PaySlipsTab({
  items,
  loading,
  fy,
  fyOptions,
  onFy,
  designation,
  activeSlip,
  onPick,
}: {
  items: Payslip[];
  loading: boolean;
  fy: string;
  fyOptions: string[];
  onFy: (fy: string) => void;
  designation: string;
  activeSlip: Payslip | null;
  onPick: (p: Payslip | null) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="block">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Select financial year</span>
          <select
            value={fy}
            onChange={(e) => onFy(e.target.value)}
            className="mt-1 block w-56 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[13px] text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
          >
            {fyOptions.map((o) => (
              <option key={o} value={o}>
                {o.replace("-", " - ")}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="text-xs text-slate-500">
        Click on the month to view the pay slip in detail.
      </p>

      {/* Skeleton while the payslips fetch is in flight — keeps the FY
          selector visible but avoids flashing "No payslips" before the
          list (which inits to []) actually arrives. */}
      {loading && <SkeletonRows rows={6} />}

      {/* MOBILE — tappable card list. The 640 px-min table forced a
          sideways swipe on phones; cards keep month + amount visible
          at any width. */}
      {!loading && (
      <>
      <ul className="space-y-2 sm:hidden">
        {items.length === 0 ? (
          <li className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-center text-[13px] text-slate-500">
            No payslips for {fy.replace("-", " – ")}.
          </li>
        ) : (
          items.map((p) => (
            <li
              key={`m-${p.id}`}
              role="button"
              tabIndex={0}
              onClick={() => onPick(p)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onPick(p)}
              className="cursor-pointer rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 transition hover:bg-slate-50 dark:hover:bg-slate-800/40 active:scale-[.99]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-indigo-600 dark:text-indigo-400">
                    {fmtMonth(p)}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 truncate">{designation}</div>
                </div>
                <div className="text-right">
                  <div className="text-[13px] font-semibold text-emerald-700 dark:text-emerald-300">
                    ₹{Number(p.net).toLocaleString("en-IN")}
                  </div>
                  <div className="text-[10px] text-slate-500">in-hand</div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>Gross</span>
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  ₹{Number(p.gross).toLocaleString("en-IN")}
                </span>
              </div>
            </li>
          ))
        )}
      </ul>

      {/* DESKTOP — table once we have horizontal room. */}
      <div className="hidden sm:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-[13px] min-w-[640px]">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Month</th>
              <th className="px-3 py-2">Title</th>
              <th className="px-3 py-2 text-right">Gross Salary</th>
              <th className="px-3 py-2 text-right">In-hand Salary</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-[13px] text-slate-500">
                  No payslips for {fy.replace("-", " – ")}.
                </td>
              </tr>
            ) : (
              items.map((p) => (
                <tr
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  className="border-b border-slate-100 dark:border-slate-800/60 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500"
                  onClick={() => onPick(p)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onPick(p);
                    }
                  }}
                >
                  <td className="px-3 py-2 font-medium text-indigo-600 dark:text-indigo-400">{fmtMonth(p)}</td>
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{designation}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                    ₹{Number(p.gross).toLocaleString("en-IN")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                    ₹{Number(p.net).toLocaleString("en-IN")}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

      {activeSlip && (
        <PayslipDetailModal slip={activeSlip} onClose={() => onPick(null)} />
      )}
    </div>
  );
}

function PayslipDetailModal({ slip, onClose }: { slip: Payslip; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalA11y(ref, { open: true, onClose });
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">{fmtMonth(slip)}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
              ₹{Number(slip.net).toLocaleString("en-IN")}
              <span className="ml-2 text-[13px] font-normal text-slate-500 dark:text-slate-400">net</span>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Gross</div>
            <div className="mt-1 text-base font-semibold tabular-nums">
              ₹{Number(slip.gross).toLocaleString("en-IN")}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">Deductions</div>
            <div className="mt-1 text-base font-semibold tabular-nums">
              ₹{Number(slip.deductions).toLocaleString("en-IN")}
            </div>
          </div>
        </div>

        {slip.snapshot && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 text-[11px]">
            <DayStat label="Standard" value={slip.snapshot.standard_days} />
            <DayStat label="Paid" value={slip.snapshot.paid_days} tone="emerald" />
            <DayStat label="Leave" value={slip.snapshot.leave_days} />
          </div>
        )}

        <div className="mt-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
            Components
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <table className="w-full text-[13px]">
              <tbody>
                {(slip.items || []).map((it, i) => (
                  <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                    <td className="px-3 py-2">{it.label}</td>
                    <td className="px-3 py-2 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      {it.kind}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      ₹{Number(it.amount).toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function DayStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number | undefined;
  tone?: "emerald" | "amber";
}) {
  if (value === undefined || value === null) return null;
  const palette =
    tone === "emerald"
      ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
      : tone === "amber"
        ? "border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
        : "border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-slate-800 dark:text-slate-200";
  return (
    <div className={`rounded-lg border px-3 py-2 ${palette}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide opacity-80">{label}</div>
      <div className="mt-0.5 text-base font-semibold">{Number(value)}</div>
    </div>
  );
}

// ============================================================
// Compensation Tab
// ============================================================

function CompensationTab({
  salary,
  employeeName,
}: {
  salary: SalaryStructure | null;
  employeeName?: string;
}) {
  if (!salary) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center text-[13px] text-slate-500 dark:text-slate-400">
        Salary structure not configured yet. Please contact your admin.
      </div>
    );
  }

  const annual = Number(salary.ctc_annual || 0);
  const earnings = (salary.components || []).filter((c) => c.kind === "earning");
  const deductionsList = (salary.components || []).filter((c) => c.kind === "deduction");
  const monthlyGross = earnings.reduce((s, c) => s + Number(c.amount || 0), 0);

  // Bucket components for the donut chart. Only two buckets: the fixed
  // monthly earnings (×12) and whatever's left of the annual CTC as
  // "variable". There is no separate "Other" bucket — variableAnnual
  // already absorbs the entire remainder (annual − fixed), so an Other
  // slice computed as annual − fixed − variable was always ₹0.
  const fixedAnnual = monthlyGross * 12;
  const variableAnnual = Math.max(0, annual - fixedAnnual);

  return (
    <div className="space-y-4">
      <div className="text-[13px] text-slate-500 dark:text-slate-400">
        {employeeName ? <span><b className="text-slate-800 dark:text-slate-200">{employeeName}</b>&apos;s pay details</span> : "Pay details"}
      </div>

      {/* Annual CTC card */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <DonutChart
            slices={[
              { label: "Fixed", value: fixedAnnual, color: "#10b981" },
              { label: "Variable", value: variableAnnual, color: "#3b82f6" },
            ]}
            size={180}
          />

          <div className="flex-1 min-w-0">
            <div className="text-sm text-slate-600 dark:text-slate-400">Annual CTC</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-3xl sm:text-4xl font-semibold text-slate-900 dark:text-slate-100">
                ₹{annual.toLocaleString("en-IN")}
              </span>
              <span className="text-base text-slate-500">.00</span>
            </div>

            <div className="mt-4 space-y-2 text-sm">
              <CTCRow label="Fixed" value={fixedAnnual} dotColor="#10b981" />
              <CTCRow label="Variable" value={variableAnnual} dotColor="#3b82f6" />
            </div>
          </div>
        </div>
      </div>

      {/* Deductions / Perquisites */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <SmallCard
          Icon={MinusCircle}
          label="Deductions"
          value={
            deductionsList.reduce((s, c) => s + Number(c.amount || 0), 0) * 12
          }
        />
        <SmallCard Icon={Sparkles} label="Perquisites" value={0} />
      </div>

      {/* Components table — Per Month / Per Year */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
            <Banknote className="h-4 w-4" strokeWidth={2} />
          </span>
          <div>
            <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">Fixed</div>
            <div className="text-[11px] text-slate-500">Monthly earning components</div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[480px]">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Component</th>
                <th className="px-3 py-2 text-right">Per Month</th>
                <th className="px-3 py-2 text-right">Per Year</th>
              </tr>
            </thead>
            <tbody>
              {earnings.map((c) => {
                const m = Number(c.amount || 0);
                return (
                  <tr key={c.code} className="border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                    <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{c.label}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      ₹{m.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      ₹{(m * 12).toLocaleString("en-IN")}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-50 dark:bg-slate-800/40 font-semibold">
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  ₹{monthlyGross.toLocaleString("en-IN")}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  ₹{(monthlyGross * 12).toLocaleString("en-IN")}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function CTCRow({
  label,
  value,
  dotColor,
}: {
  label: string;
  value: number;
  dotColor: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="inline-flex items-center gap-2 text-slate-400 dark:text-slate-500">
        <span
          className="inline-block h-2.5 w-2.5 rounded-full"
          style={{ background: dotColor }}
        />
        {label}
      </span>
      <span className="font-mono text-slate-900 dark:text-slate-100">
        ₹{value.toLocaleString("en-IN")}
        <span className="text-slate-500">.00</span>
      </span>
    </div>
  );
}

function SmallCard({
  Icon,
  label,
  value,
}: {
  Icon: LucideIcon;
  label: string;
  value: number;
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center gap-2.5">
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-400">
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
        <div className="mt-0.5 text-base font-semibold">
          ₹{value.toLocaleString("en-IN")}
          <span className="text-slate-500">.00</span>
        </div>
      </div>
    </div>
  );
}

// SVG donut chart
function DonutChart({
  slices,
  size = 180,
}: {
  slices: { label: string; value: number; color: string }[];
  size?: number;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  const r = size / 2 - 16;
  const cx = size / 2;
  const cy = size / 2;
  const stroke = 18;

  let cum = 0;
  const arcs = slices
    .filter((s) => s.value > 0)
    .map((s) => {
      const start = (cum / total) * 360;
      cum += s.value;
      const end = (cum / total) * 360;
      return { ...s, start, end };
    });

  // Screen-reader summary of the split — e.g. "Pay split: Fixed
  // ₹6,00,000 (75%), Variable ₹2,00,000 (25%)."
  const ariaLabel =
    "Pay split: " +
    slices
      .filter((s) => s.value > 0)
      .map(
        (s) =>
          `${s.label} ₹${s.value.toLocaleString("en-IN")} (${Math.round(
            (s.value / total) * 100
          )}%)`
      )
      .join(", ");

  return (
    <svg width={size} height={size} className="shrink-0" role="img" aria-label={ariaLabel}>
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="rgb(30 41 59)"
        strokeWidth={stroke}
      />
      {arcs.map((a, i) => (
        <path
          key={i}
          d={describeArc(cx, cy, r, a.start, a.end)}
          fill="none"
          stroke={a.color}
          strokeWidth={stroke}
          strokeLinecap="butt"
        />
      ))}
    </svg>
  );
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
) {
  const start = polarToCartesian(cx, cy, r, endDeg);
  const end = polarToCartesian(cx, cy, r, startDeg);
  const large = endDeg - startDeg <= 180 ? 0 : 1;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 0 ${end.x} ${end.y}`;
}

function polarToCartesian(cx: number, cy: number, r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}
