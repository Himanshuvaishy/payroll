"use client";

// Client-side table sorting + pagination helpers. Keeps long lists
// (employees, applicants, talent-pool, reimbursement rollups, jobs)
// sortable by any column and paged so they don't scroll forever.
//
//   const sort = useTableSort(rows, {
//     name: (r) => r.name ?? "",
//     amount: (r) => Number(r.amount),
//     added: (r) => r.inserted_at,
//   }, { key: "added", dir: "desc" });
//   const page = usePagination(sort.sorted, 25);
//   ...
//   <th><SortHeader label="Amount" sortKey="amount" state={sort} /></th>
//   {page.paged.map(...)}
//   <Pagination state={page} />

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";

export type SortDir = "asc" | "desc";

type SortVal = string | number | null | undefined;

function cmp(a: SortVal, b: SortVal): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

export type SortState<T> = {
  sorted: T[];
  key: string | null;
  dir: SortDir;
  toggle: (k: string) => void;
};

export function useTableSort<T>(
  rows: T[],
  accessors: Record<string, (row: T) => SortVal>,
  initial?: { key: string; dir?: SortDir }
): SortState<T> {
  const [key, setKey] = useState<string | null>(initial?.key ?? null);
  const [dir, setDir] = useState<SortDir>(initial?.dir ?? "asc");

  const sorted = useMemo(() => {
    if (!key || !accessors[key]) return rows;
    const get = accessors[key];
    const factor = dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => cmp(get(a), get(b)) * factor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, key, dir]);

  const toggle = (k: string) => {
    if (k === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setKey(k);
      setDir("asc");
    }
  };

  return { sorted, key, dir, toggle };
}

export function SortHeader<T>({
  label,
  sortKey,
  state,
  className = "",
  align = "left",
}: {
  label: string;
  sortKey: string;
  state: SortState<T>;
  className?: string;
  align?: "left" | "right";
}) {
  const active = state.key === sortKey;
  const Icon = !active ? ChevronsUpDown : state.dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      onClick={() => state.toggle(sortKey)}
      aria-sort={active ? (state.dir === "asc" ? "ascending" : "descending") : "none"}
      className={`group inline-flex items-center gap-1 ${
        align === "right" ? "flex-row-reverse" : ""
      } hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:text-slate-200 ${className}`}
    >
      <span>{label}</span>
      <Icon
        className={`h-3.5 w-3.5 ${
          active
            ? "text-indigo-600 dark:text-indigo-400"
            : "text-slate-300 group-hover:text-slate-400 dark:text-slate-600"
        }`}
        strokeWidth={2}
      />
    </button>
  );
}

export type PageState<T> = {
  paged: T[];
  page: number;
  setPage: (p: number) => void;
  pageCount: number;
  total: number;
  pageSize: number;
  from: number;
  to: number;
};

export function usePagination<T>(rows: T[], pageSize = 25): PageState<T> {
  const [page, setPage] = useState(1);
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [pageCount, page]);

  const start = (page - 1) * pageSize;
  const paged = rows.slice(start, start + pageSize);
  return {
    paged,
    page,
    setPage,
    pageCount,
    total,
    pageSize,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total),
  };
}

export function Pagination<T>({
  state,
  className = "",
}: {
  state: PageState<T>;
  className?: string;
}) {
  if (state.pageCount <= 1) return null;
  const btn =
    "rounded-lg border border-slate-300 px-3 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";
  return (
    <div
      className={`flex items-center justify-between gap-3 pt-3 text-xs text-slate-500 ${className}`}
    >
      <span className="tabular-nums">
        {state.from}–{state.to} of {state.total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={btn}
          disabled={state.page <= 1}
          onClick={() => state.setPage(state.page - 1)}
        >
          Prev
        </button>
        <span className="tabular-nums">
          {state.page} / {state.pageCount}
        </span>
        <button
          type="button"
          className={btn}
          disabled={state.page >= state.pageCount}
          onClick={() => state.setPage(state.page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
