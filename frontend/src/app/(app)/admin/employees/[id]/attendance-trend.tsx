"use client";

/**
 * Attendance trend line chart for the admin employee detail page.
 *
 * Pure SVG, no charting library. Fetches /employees/:id/attendance-trend
 * (which returns the last N months of working_days / worked / rate)
 * and draws a single rate-percent line over a labelled axis. Each
 * data point carries a hover dot with a tooltip showing the exact
 * worked / working_days fraction so the admin can answer "what was
 * her attendance in April?" with one glance.
 *
 * Sized to fit the same 2xl-rounded card as the surrounding
 * Lifetime summary section. Responsive: the SVG viewBox stays 600x180
 * and CSS scales it to the parent width.
 */

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type TrendMonth = {
  month: string;       // "2026-05"
  label: string;       // "May 26"
  start_date: string;
  end_date: string;
  working_days: number;
  absent: number;
  leave_days: number;
  worked: number;
  rate: number;        // 0.0 .. 1.0
};

export function AttendanceTrendChart({ employeeId }: { employeeId: number }) {
  const [series, setSeries] = useState<TrendMonth[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await api<{ data: { months: TrendMonth[] } }>(
          `/employees/${employeeId}/attendance-trend?months=6`
        );
        if (!cancelled) setSeries(r.data.months);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : "Could not load trend");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employeeId]);

  if (err) {
    return (
      <section className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-700 dark:text-rose-300">
        Trend failed to load: {err}
      </section>
    );
  }

  if (!series) {
    return (
      <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-sm text-slate-500">
        Loading attendance trend…
      </section>
    );
  }

  // Chart geometry. viewBox stays fixed; the SVG scales to its
  // container via CSS width=100%.
  const W = 600;
  const H = 180;
  const PAD_L = 36; // room for the % axis ticks
  const PAD_R = 12;
  const PAD_T = 14;
  const PAD_B = 26; // room for month labels
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const n = series.length;
  // X positions: equally spaced from PAD_L to W-PAD_R.
  const xFor = (i: number) =>
    n === 1 ? PAD_L + innerW / 2 : PAD_L + (innerW * i) / (n - 1);
  // Y position: 0% at bottom, 100% at top.
  const yFor = (rate: number) => PAD_T + innerH * (1 - clamp(rate, 0, 1));

  // Path string for the line.
  const linePath = series
    .map((m, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(m.rate).toFixed(1)}`)
    .join(" ");

  // Area below the line — adds a soft fill so the trend is more
  // legible at small sizes.
  const areaPath =
    `${linePath} ` +
    `L ${xFor(n - 1).toFixed(1)} ${(PAD_T + innerH).toFixed(1)} ` +
    `L ${xFor(0).toFixed(1)} ${(PAD_T + innerH).toFixed(1)} Z`;

  // Y-axis tick marks at 0/50/100%.
  const yTicks = [0, 0.5, 1];

  // Average rate for the headline number.
  const avg =
    series.reduce((acc, m) => acc + m.rate, 0) / Math.max(1, series.length);
  const latest = series[series.length - 1];
  const latestPct = Math.round(latest.rate * 100);
  const avgPct = Math.round(avg * 100);

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Attendance trend
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Last {series.length} months · % of working days actually worked
          </p>
        </div>
        <div className="flex items-baseline gap-4 text-xs text-slate-600 dark:text-slate-400">
          <div>
            <span className="font-mono text-base font-semibold text-emerald-700 dark:text-emerald-300">
              {latestPct}%
            </span>
            <span className="ml-1">this month</span>
          </div>
          <div>
            <span className="font-mono text-base font-semibold text-slate-800 dark:text-slate-200">
              {avgPct}%
            </span>
            <span className="ml-1">avg</span>
          </div>
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto"
          role="img"
          aria-label={`Attendance trend for the last ${series.length} months. Latest ${latestPct} percent, average ${avgPct} percent.`}
        >
          {/* Y-axis tick lines */}
          {yTicks.map((t) => (
            <g key={t}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={yFor(t)}
                y2={yFor(t)}
                className="stroke-slate-200 dark:stroke-slate-700"
                strokeWidth={1}
                strokeDasharray={t === 0 ? "" : "3 3"}
              />
              <text
                x={PAD_L - 6}
                y={yFor(t) + 3}
                className="fill-slate-500 text-[10px]"
                textAnchor="end"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {Math.round(t * 100)}%
              </text>
            </g>
          ))}

          {/* Filled area under line — emerald with low alpha. */}
          <path d={areaPath} className="fill-emerald-500/10 dark:fill-emerald-400/10" />

          {/* The actual line */}
          <path
            d={linePath}
            className="stroke-emerald-600 dark:stroke-emerald-400"
            strokeWidth={2}
            fill="none"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Data points + hover hit-areas */}
          {series.map((m, i) => {
            const x = xFor(i);
            const y = yFor(m.rate);
            const active = hoverIdx === i;
            return (
              <g key={m.month}>
                <circle
                  cx={x}
                  cy={y}
                  r={active ? 5 : 3.5}
                  className={`fill-emerald-600 dark:fill-emerald-400 ${active ? "" : "stroke-white dark:stroke-slate-900"}`}
                  strokeWidth={2}
                />
                {/* Larger transparent hit target so the dot is easy
                    to hit on touch screens. */}
                <rect
                  x={x - innerW / (2 * Math.max(1, n - 1)) || x - 30}
                  y={PAD_T}
                  width={innerW / Math.max(1, n - 1) || 60}
                  height={innerH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                  onTouchStart={() => setHoverIdx(i)}
                  style={{ cursor: "pointer" }}
                />
                <text
                  x={x}
                  y={H - 8}
                  className="fill-slate-500 text-[10px]"
                  textAnchor="middle"
                >
                  {m.label}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Tooltip — floats above the SVG, positioned absolutely
            within the relative container. Visible only on hover. */}
        {hoverIdx !== null && series[hoverIdx] && (
          <TrendTooltip
            month={series[hoverIdx]}
            x={(xFor(hoverIdx) / W) * 100}
          />
        )}
      </div>
    </section>
  );
}

function TrendTooltip({ month, x }: { month: TrendMonth; x: number }) {
  // Anchor near the dot horizontally, clamped so the tooltip
  // doesn't overflow the right edge for the latest month.
  const left = `${Math.min(85, Math.max(5, x))}%`;
  return (
    <div
      className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs shadow-lg"
      style={{ left }}
    >
      <div className="font-semibold text-slate-900 dark:text-slate-100">
        {month.label}
      </div>
      <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-slate-600 dark:text-slate-400">
        <span>Worked</span>
        <span className="text-right font-mono text-emerald-700 dark:text-emerald-300">
          {fmt(month.worked)} / {month.working_days}
        </span>
        <span>Absent</span>
        <span className="text-right font-mono text-rose-700 dark:text-rose-300">
          {month.absent}
        </span>
        <span>Leave</span>
        <span className="text-right font-mono text-violet-700 dark:text-violet-300">
          {fmt(month.leave_days)}
        </span>
        <span>Rate</span>
        <span className="text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
          {Math.round(month.rate * 100)}%
        </span>
      </div>
    </div>
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
