// Shared date helpers used by date-range filters across the app.
// Keeps the YYYY-MM-DD format the API expects, and the Indian FY
// rule (Apr 1 → Mar 31) in one place.

export function isoDay(d: Date): string {
  return d.toLocaleDateString("en-CA"); // YYYY-MM-DD
}

export function today(): string {
  return isoDay(new Date());
}

export function firstOfMonth(now: Date = new Date()): string {
  return isoDay(new Date(now.getFullYear(), now.getMonth(), 1));
}

export function lastOfMonth(now: Date = new Date()): string {
  return isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
}

export function yesterday(now: Date = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return isoDay(d);
}

// Format an ISO date string ("2026-05-22") as DD/MM/YYYY ("22/05/2026").
// Indian SMB convention; matches Divya's preferred format on the
// approvals queue and leave history tables. Returns the input unchanged
// if it doesn't match the YYYY-MM-DD pattern, so legacy strings or
// "—" placeholders pass through safely.
export function formatIndianDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function firstOfPrevMonth(now: Date = new Date()): string {
  return isoDay(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

export function lastOfPrevMonth(now: Date = new Date()): string {
  return isoDay(new Date(now.getFullYear(), now.getMonth(), 0));
}

// Indian Financial Year: Apr 1 of year Y → Mar 31 of year Y+1.
// `fyForDate(2025-12-15)` → "2025-2026". `fyForDate(2026-02-10)` → "2025-2026".
export function fyForDate(d: Date = new Date()): string {
  const fyStart = d.getMonth() + 1 >= 4 ? d.getFullYear() : d.getFullYear() - 1;
  return `${fyStart}-${fyStart + 1}`;
}

export function fyBounds(now: Date = new Date()): { from: string; to: string } {
  const fyStartYear = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    from: isoDay(new Date(fyStartYear, 3, 1)), // Apr 1
    to: isoDay(new Date(fyStartYear + 1, 2, 31)), // Mar 31 next year
  };
}

export type DateRangePreset =
  | "today"
  | "yesterday"
  | "month"
  | "lastMonth"
  | "fy"
  | "all"
  | "ongoing"
  | "upcoming"
  | "custom";

export type DateRange = {
  from: string;
  to: string;
  preset: DateRangePreset;
};

// "All" uses a sentinel epoch-to-far-future so the same comparators work
// without having to special-case the preset in every callsite.
const ALL_FROM = "0001-01-01";
const ALL_TO = "9999-12-31";

export function rangeForPreset(preset: DateRangePreset, now: Date = new Date()): DateRange {
  switch (preset) {
    case "today": {
      const t = isoDay(now);
      return { from: t, to: t, preset };
    }

    case "yesterday": {
      const y = yesterday(now);
      return { from: y, to: y, preset };
    }

    case "month":
      // Full calendar month — covers future-dated rows (e.g. an
      // approved leave for next week) instead of capping at today.
      // Attendance/reimbursements have no future rows so the wider
      // upper bound is harmless there.
      return { from: firstOfMonth(now), to: lastOfMonth(now), preset };

    case "lastMonth":
      return { from: firstOfPrevMonth(now), to: lastOfPrevMonth(now), preset };

    case "fy": {
      const { from, to } = fyBounds(now);
      return { from, to, preset };
    }

    case "all":
      return { from: ALL_FROM, to: ALL_TO, preset };

    case "ongoing":
    case "upcoming":
      // Both span today → far-future for the date inputs; the leave list
      // (admin-leaves) splits them client-side — ongoing = active now
      // (start ≤ today ≤ end), upcoming = starts after today.
      return { from: isoDay(now), to: ALL_TO, preset };

    case "custom":
      // Caller controls custom range; default to "this month" if invoked
      // without explicit bounds.
      return { from: firstOfMonth(now), to: lastOfMonth(now), preset };
  }
}

export function isWithinRange(dateStr: string, range: DateRange): boolean {
  if (!dateStr) return false;
  return dateStr >= range.from && dateStr <= range.to;
}

// Render label for the range header. "All" shows the literal word; any
// other preset shows "from → to" in DD/MM/YYYY (Indian SMB convention).
export function rangeLabel(range: DateRange): string {
  if (range.preset === "all") return "All time";
  return `${formatIndianDate(range.from)} → ${formatIndianDate(range.to)}`;
}

// "9 Jun 2026" — unambiguous DD Mon YYYY format used across every
// ATS surface (applicants list, candidate detail, interviews, job
// detail, public listings). Replaces ad-hoc `.toLocaleDateString()`
// calls that produced "6/9/2026" — Indian users read that as 6 Sep
// but the browser meant 9 Jun. Per Om 2026-06-09. Accepts a date
// string ("2026-06-09T08:30:00Z"), a Date, or null/undefined.
export function formatDateLong(d: string | Date | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

// "9 Jun 2026, 3:00 PM" — same date part as formatDateLong + 12-hour
// clock with no seconds. Use this for timestamps where the time of
// day matters (interview slots, last-update markers). Per Om
// 2026-06-09.
export function formatDateTimeLong(
  d: string | Date | null | undefined
): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (isNaN(date.getTime())) return "—";
  const datePart = date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}
