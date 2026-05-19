"use client";

import { type ReactNode } from "react";
import {
  type DateRange,
  type DateRangePreset,
  rangeForPreset,
  rangeLabel,
} from "@/lib/dates";

type Props = {
  range: DateRange;
  onChange: (range: DateRange) => void;
  // Optional right-aligned summary text — e.g. "2 approved day(s) · 2 record(s)"
  summary?: ReactNode;
  // Hide pills you don't want. Default: all four.
  presets?: DateRangePreset[];
  // Tweak "All" label per-context (e.g. "All time" / "All claims").
  allLabel?: string;
  className?: string;
};

const DEFAULT_PRESETS: DateRangePreset[] = ["month", "lastMonth", "fy", "all"];

const PRESET_LABEL: Record<DateRangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  month: "This month",
  lastMonth: "Last month",
  fy: "This FY",
  all: "All",
  custom: "Custom",
};

export function DateRangeFilter({
  range,
  onChange,
  summary,
  presets = DEFAULT_PRESETS,
  allLabel,
  className,
}: Props) {
  function applyPreset(preset: DateRangePreset) {
    onChange(rangeForPreset(preset));
  }

  function setCustomFrom(from: string) {
    onChange({ ...range, from, preset: "custom" });
  }

  function setCustomTo(to: string) {
    onChange({ ...range, to, preset: "custom" });
  }

  // For the custom inputs we show the actual range values, but on
  // the "All" preset we show empty so the user isn't confused by
  // the sentinel epoch dates.
  const fromValue = range.preset === "all" ? "" : range.from;
  const toValue = range.preset === "all" ? "" : range.to;

  return (
    <div className={`space-y-2 ${className || ""}`}>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/40 p-3">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Show
        </span>
        {presets.map((p) => (
          <Pill
            key={p}
            active={range.preset === p}
            onClick={() => applyPreset(p)}
          >
            {p === "all" && allLabel ? allLabel : PRESET_LABEL[p]}
          </Pill>
        ))}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={fromValue}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
          />
          <span aria-hidden className="text-xs text-slate-500">
            →
          </span>
          <input
            type="date"
            value={toValue}
            onChange={(e) => setCustomTo(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {summary !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <span className="font-medium text-slate-700">{rangeLabel(range)}</span>
          <span>{summary}</span>
        </div>
      )}
    </div>
  );
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
        active
          ? "bg-indigo-100 text-indigo-700 ring-1 ring-indigo-300"
          : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
      }`}
    >
      {children}
    </button>
  );
}
