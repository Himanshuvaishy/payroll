"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/page-header";

type SlabRow = {
  from: number;
  to: number | null;
  rate: number;
  taxable_in_slab: number;
  tax: number;
};

type ChapterViaItem = {
  section: string;
  label: string;
  claimed: number;
  allowed: number;
  cap: number | null;
};

type RegimeResult = {
  regime: "new" | "old";
  annual_gross: number;
  monthly_gross: number;
  standard_deduction: number;
  hra_exemption: number;
  chapter_via: { total: number; items: ChapterViaItem[] };
  taxable_income: number;
  tax_before_rebate: number;
  rebate_87a: number;
  tax_after_rebate: number;
  cess: number;
  total_tax: number;
  monthly_tds: number;
  net_in_hand: number;
  net_in_hand_monthly: number;
  slab_breakup: SlabRow[];
};

type Projection = {
  employee: { id: number; employee_code: string };
  annual_gross: number;
  recommendation: "new" | "old";
  new_regime: RegimeResult;
  old_regime: RegimeResult;
  declarations: { section: string; label: string; amount: string }[];
};

type AdminProjectionRow = {
  employee: { id: number; employee_code: string; name: string | null; email: string | null };
  annual_gross: number;
  has_salary: boolean;
  recommendation: "new" | "old";
  new_regime: { total_tax: number; monthly_tds: number; net_in_hand_monthly: number };
  old_regime: { total_tax: number; monthly_tds: number; net_in_hand_monthly: number };
};

export default function TaxPage() {
  const { me } = useAuth();
  const isAdmin = me?.role === "admin" || me?.role === "owner";

  const isOwner = me?.role === "owner";
  const [view, setView] = useState<"mine" | "all">("mine");
  const [proj, setProj] = useState<Projection | null>(null);
  const [adminRows, setAdminRows] = useState<AdminProjectionRow[] | null>(null);
  const [drilldown, setDrilldown] = useState<number | null>(null);
  const [active, setActive] = useState<"new" | "old">("new");
  const [err, setErr] = useState<string | null>(null);

  // Effective view — owners always see "all" (they have no employee record
  // so /tax/projection 404s for them). Avoids the "Loading…" flicker that
  // used to happen while waiting for the 404 to fall back.
  const effectiveView: "mine" | "all" = isOwner ? "all" : view;

  // Default admins to "All employees" view once auth resolves.
  useEffect(() => {
    if (isAdmin) setView("all");
  }, [isAdmin]);

  useEffect(() => {
    if (!me) return;
    setErr(null);

    if (
      (effectiveView === "all" && isAdmin) ||
      (isOwner && !drilldown)
    ) {
      setProj(null);
      void api<{ data: AdminProjectionRow[] }>("/tax/projection/all")
        .then((r) => setAdminRows(r.data))
        .catch((e: Error) =>
          setErr(e.message || "Could not load projections")
        );
    } else {
      const path =
        drilldown && isAdmin
          ? `/tax/projection?employee_id=${drilldown}`
          : "/tax/projection";
      void api<{ data: Projection }>(path)
        .then((r) => {
          setProj(r.data);
          setActive(r.data.recommendation);
        })
        .catch((e: Error) => {
          if (isOwner) {
            // Shouldn't reach here since effectiveView forces "all", but
            // belt-and-braces — bounce them to the admin overview.
            setView("all");
          } else {
            setErr(e.message || "Could not load projection");
          }
        });
    }
  }, [effectiveView, drilldown, me, isAdmin, isOwner]);

  if (err) {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-[13px] text-rose-700 dark:text-rose-300">
        {err}
      </div>
    );
  }

  // Admin: all-employees overview
  if (isAdmin && effectiveView === "all" && !drilldown) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Tax Deductions"
          subtitle="FY 2025-26 / AY 2026-27 — projected tax for every employee in this company."
          right={
            !isOwner ? (
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                <Tab active onClick={() => setView("all")}>
                  All employees
                </Tab>
                <Tab
                  active={false}
                  onClick={() => {
                    setDrilldown(null);
                    setView("mine");
                  }}
                >
                  My tax
                </Tab>
              </div>
            ) : null
          }
        />

        {!adminRows ? (
          <div className="text-sm text-slate-600 dark:text-slate-400">Loading…</div>
        ) : adminRows.length === 0 ? (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4 text-[13px] text-amber-700 dark:text-amber-300">
            No employees yet. Invite your team from the Employees page.
          </div>
        ) : (
          <AdminProjectionTable
            rows={adminRows}
            onDrillDown={(empId) => {
              setDrilldown(empId);
              setView("mine");
            }}
          />
        )}
      </div>
    );
  }

  if (!proj) {
    return <div className="text-sm text-slate-600 dark:text-slate-400">Loading…</div>;
  }

  if (proj.annual_gross === 0) {
    return (
      <div className="space-y-5">
        <PageHeader title="Tax Deductions" />
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4 text-[13px] text-amber-700 dark:text-amber-300">
          {isAdmin
            ? "This employee doesn't have a salary structure set yet. Set their salary first from Admin → Employees → click their row → Set salary."
            : "Your salary structure isn't set yet — once your admin defines your CTC and pay components, this page will show a full breakdown of your annual tax under both the new and old regimes."}
        </div>
        {isAdmin && (
          <button
            onClick={() => {
              setDrilldown(null);
              setView("all");
            }}
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            ← Back to all employees
          </button>
        )}
      </div>
    );
  }

  const r = active === "new" ? proj.new_regime : proj.old_regime;
  const otherR = active === "new" ? proj.old_regime : proj.new_regime;
  const cheaper = proj.recommendation;
  const otherSavings =
    cheaper === active
      ? otherR.total_tax - r.total_tax
      : r.total_tax - otherR.total_tax;

  return (
    <div className="space-y-5">
      {isAdmin && drilldown && (
        <button
          onClick={() => {
            setDrilldown(null);
            setView("all");
          }}
          className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ← Back to all employees
        </button>
      )}

      <PageHeader
        title={
          <>
            Tax Deductions
            {isAdmin && drilldown && proj.employee && (
              <span className="ml-2 text-base font-normal text-slate-600 dark:text-slate-400">
                · {proj.employee.employee_code}
              </span>
            )}
          </>
        }
        subtitle="Indian income tax projection for FY 2025-26 / AY 2026-27."
        right={
          <div className="flex flex-wrap gap-2">
            {isAdmin && !drilldown && (
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                <Tab active={view === "all"} onClick={() => setView("all")}>
                  All employees
                </Tab>
                <Tab active={view === "mine"} onClick={() => setView("mine")}>
                  My tax
                </Tab>
              </div>
            )}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
              <Tab active={active === "new"} onClick={() => setActive("new")}>
                New regime{cheaper === "new" && " ★"}
              </Tab>
              <Tab active={active === "old"} onClick={() => setActive("old")}>
                Old regime{cheaper === "old" && " ★"}
              </Tab>
            </div>
          </div>
        }
      />

      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Annual gross (CTC × 12 earnings)"
          value={`₹${proj.annual_gross.toLocaleString("en-IN")}`}
          sub={`₹${r.monthly_gross.toLocaleString("en-IN")} / month`}
        />
        <SummaryCard
          label="Total tax (annual)"
          value={`₹${r.total_tax.toLocaleString("en-IN")}`}
          sub={`includes ₹${r.cess.toLocaleString("en-IN")} cess`}
          tone="rose"
        />
        <SummaryCard
          label="Monthly TDS"
          value={`₹${r.monthly_tds.toLocaleString("en-IN")}`}
          sub="deducted at source by employer"
          tone="amber"
        />
        <SummaryCard
          label="Net in-hand (monthly)"
          value={`₹${r.net_in_hand_monthly.toLocaleString("en-IN")}`}
          sub={`₹${r.net_in_hand.toLocaleString("en-IN")} per year`}
          tone="emerald"
          highlight
        />
      </div>

      {/* Recommendation banner */}
      <div
        className={`flex items-start gap-2.5 rounded-xl border p-4 text-[13px] ${
          active === cheaper
            ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
            : "border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
        }`}
      >
        {active === cheaper ? (
          <>
            <Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              The <strong>{labelFor(active)} regime</strong> is the cheaper option for you —
              you&apos;d pay <strong>₹{otherSavings.toLocaleString("en-IN")}</strong> more under the{" "}
              {labelFor(active === "new" ? "old" : "new")} regime.
            </span>
          </>
        ) : (
          <>
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
            <span>
              The <strong>{labelFor(cheaper)} regime</strong> would save you{" "}
              <strong>₹{otherSavings.toLocaleString("en-IN")}</strong> in tax this year. Click{" "}
              <button
                onClick={() => setActive(cheaper)}
                className="underline hover:no-underline"
              >
                switch to {labelFor(cheaper)}
              </button>{" "}
              to see the cheaper breakdown.
            </span>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Computation steps */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">How we got there</h2>
          <dl className="space-y-2 text-[13px]">
            <Row label="Annual gross" amount={r.annual_gross} />
            <Row label="− Standard deduction" amount={-r.standard_deduction} />
            {r.hra_exemption > 0 && (
              <Row label="− HRA exemption" amount={-r.hra_exemption} />
            )}
            {r.chapter_via.total > 0 && (
              <Row
                label={`− Chapter VI-A deductions (${r.chapter_via.items.length})`}
                amount={-r.chapter_via.total}
              />
            )}
            <Row label="= Taxable income" amount={r.taxable_income} bold />
            <Row label="Income tax (slab-wise)" amount={r.tax_before_rebate} />
            {r.rebate_87a > 0 && (
              <Row label="− 87A rebate" amount={-r.rebate_87a} hint="Full tax waived because taxable income is within the rebate limit" />
            )}
            <Row label="+ 4% Health & Education cess" amount={r.cess} />
            <Row label="Total tax payable" amount={r.total_tax} bold tone="rose" />
            <Row label="Monthly TDS (yearly tax ÷ 12)" amount={r.monthly_tds} />
          </dl>
        </section>

        {/* Slab breakup */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Slab-wise calculation</h2>
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px] min-w-[420px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Slab</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Income in slab</th>
                  <th className="px-3 py-2 text-right">Tax</th>
                </tr>
              </thead>
              <tbody>
                {r.slab_breakup.map((s, i) => (
                  <tr
                    key={i}
                    className={`border-b border-slate-100 dark:border-slate-800/60 ${
                      s.taxable_in_slab > 0 ? "" : "text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    <td className="px-3 py-2">
                      ₹{s.from.toLocaleString("en-IN")} –{" "}
                      {s.to === null ? "above" : "₹" + s.to.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{(s.rate * 100).toFixed(0)}%</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      ₹{s.taxable_in_slab.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">₹{s.tax.toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Chapter VI-A details (old regime only) */}
      {active === "old" && r.chapter_via.items.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Chapter VI-A deductions
          </h2>
          <div className="overflow-x-auto -mx-4 px-4">
            <table className="w-full text-[13px] min-w-[480px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-3 py-2">Label</th>
                  <th className="px-3 py-2 text-right">Claimed</th>
                  <th className="px-3 py-2 text-right">Cap</th>
                  <th className="px-3 py-2 text-right">Allowed</th>
                </tr>
              </thead>
              <tbody>
                {r.chapter_via.items.map((it, i) => (
                  <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-3 py-2 font-mono text-xs">{it.section}</td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{it.label}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      ₹{it.claimed.toLocaleString("en-IN")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                      {it.cap ? `₹${it.cap.toLocaleString("en-IN")}` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      ₹{it.allowed.toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {active === "new" && proj.declarations.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-[13px] text-slate-500 dark:text-slate-400">
          You&apos;ve declared {proj.declarations.length} item(s) under Chapter VI-A. The new
          regime ignores those — switch to the old regime to see them applied.
        </div>
      )}

      <p className="text-xs text-slate-500">
        Notes — slabs and rules used: New regime FY 2025-26 (₹75k standard deduction, full
        87A rebate up to ₹7L taxable, 4% cess). Old regime FY 2025-26 (₹50k standard
        deduction, 80C/80D/HRA from your declarations, 87A up to ₹5L taxable, 4% cess).
        TDS is the monthly tax your employer deducts and pays the Income Tax Department on
        your behalf — it&apos;s your money paid in advance, reconciled in your annual return.
      </p>
    </div>
  );
}

function labelFor(r: "new" | "old"): string {
  return r === "new" ? "new" : "old";
}

function Tab({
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
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1 text-[13px] font-medium transition ${
        active ? "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300" : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
      }`}
    >
      {children}
    </button>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  tone,
  highlight,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "rose" | "amber" | "emerald";
  highlight?: boolean;
}) {
  const palette =
    tone === "rose"
      ? "border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300"
      : tone === "amber"
        ? "border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300"
        : tone === "emerald"
          ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
          : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200";
  return (
    <div className={`rounded-xl border p-4 ${palette}`}>
      <div className="text-[11px] font-medium uppercase tracking-wide opacity-80">{label}</div>
      <div className={`mt-1 font-semibold ${highlight ? "text-2xl" : "text-xl"}`}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[11px] opacity-70">{sub}</div>}
    </div>
  );
}

function AdminProjectionTable({
  rows,
  onDrillDown,
}: {
  rows: AdminProjectionRow[];
  onDrillDown: (employeeId: number) => void;
}) {
  const router = useRouter();

  const totalTax = rows.reduce(
    (s, r) => s + (r.recommendation === "new" ? r.new_regime.total_tax : r.old_regime.total_tax),
    0
  );
  const totalMonthlyTds = rows.reduce(
    (s, r) =>
      s + (r.recommendation === "new" ? r.new_regime.monthly_tds : r.old_regime.monthly_tds),
    0
  );
  const totalGross = rows.reduce((s, r) => s + r.annual_gross, 0);
  const withSalary = rows.filter((r) => r.has_salary).length;

  return (
    <>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <SummaryCard
          label="Employees"
          value={`${rows.length}`}
          sub={`${withSalary} with salary set`}
        />
        <SummaryCard
          label="Total annual gross"
          value={`₹${totalGross.toLocaleString("en-IN")}`}
          sub="across all employees"
        />
        <SummaryCard
          label="Total monthly TDS"
          value={`₹${totalMonthlyTds.toLocaleString("en-IN")}`}
          sub={`under each employee's recommended regime`}
          tone="amber"
        />
        <SummaryCard
          label="Total annual tax"
          value={`₹${totalTax.toLocaleString("en-IN")}`}
          sub="optimised per employee"
          tone="rose"
        />
      </div>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Per-employee projection</h2>
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full text-[13px] min-w-[820px]">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Employee</th>
                <th className="px-3 py-2 text-right">Annual gross</th>
                <th className="px-3 py-2">Recommended</th>
                <th className="px-3 py-2 text-right">Annual tax</th>
                <th className="px-3 py-2 text-right">Monthly TDS</th>
                <th className="px-3 py-2 text-right">In-hand (m)</th>
                <th className="px-3 py-2 text-right"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const chosen =
                  r.recommendation === "new" ? r.new_regime : r.old_regime;
                // Drilldown to the tax breakdown only makes sense
                // when a salary exists. For employees with no salary
                // set, the whole row + View link routes to the
                // employee's detail page where admin can add one.
                const employeeHref = `/admin/employees/${r.employee.id}`;
                const handleRowClick = () => {
                  if (r.has_salary) {
                    onDrillDown(r.employee.id);
                  } else {
                    router.push(employeeHref);
                  }
                };
                return (
                  <tr
                    key={r.employee.id}
                    className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition"
                    onClick={handleRowClick}
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium">{r.employee.name || "—"}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {r.employee.employee_code}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.has_salary ? (
                        `₹${r.annual_gross.toLocaleString("en-IN")}`
                      ) : (
                        <span className="text-amber-600 text-xs">No salary set</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {/* The "new"/"old" pill is meaningless without a
                          salary to calculate against — show a dash
                          instead of incorrectly recommending a regime. */}
                      {r.has_salary ? (
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                            r.recommendation === "new"
                              ? "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300"
                              : "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {r.recommendation}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.has_salary ? `₹${chosen.total_tax.toLocaleString("en-IN")}` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.has_salary ? `₹${chosen.monthly_tds.toLocaleString("en-IN")}` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium text-emerald-700 dark:text-emerald-300">
                      {r.has_salary
                        ? `₹${chosen.net_in_hand_monthly.toLocaleString("en-IN")}`
                        : "—"}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {/* Explicit Link so the action is keyboard-
                          navigable and the cursor shows a real link
                          on hover. Click on the Link still bubbles
                          to the row onClick (handled by stopProp)
                          unless this is a "Set salary" case, where
                          we send admin directly to the employee
                          profile to add a structure. */}
                      {r.has_salary ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDrillDown(r.employee.id);
                          }}
                          className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 hover:underline"
                        >
                          View →
                        </button>
                      ) : (
                        <Link
                          href={employeeHref}
                          onClick={(e) => e.stopPropagation()}
                          className="text-xs font-medium text-amber-700 dark:text-amber-300 hover:text-amber-800 hover:underline"
                        >
                          Set salary →
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Row({
  label,
  amount,
  bold,
  tone,
  hint,
}: {
  label: string;
  amount: number;
  bold?: boolean;
  tone?: "rose";
  hint?: string;
}) {
  const colorClass = tone === "rose" ? "text-rose-700 dark:text-rose-300" : "text-slate-900 dark:text-slate-100";
  return (
    <div
      className={`flex items-baseline justify-between gap-3 border-b border-slate-100 dark:border-slate-800/60 pb-2 last:border-0 ${
        bold ? "text-base" : ""
      }`}
    >
      <div>
        <dt className={bold ? `font-semibold ${colorClass}` : "text-slate-500 dark:text-slate-400"}>{label}</dt>
        {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
      </div>
      <dd
        className={`font-mono tabular-nums ${bold ? `font-semibold ${colorClass}` : "text-slate-500 dark:text-slate-400"} ${
          amount < 0 ? "text-emerald-700 dark:text-emerald-300" : ""
        }`}
      >
        {amount < 0 ? "−" : ""}₹{Math.abs(amount).toLocaleString("en-IN")}
      </dd>
    </div>
  );
}
