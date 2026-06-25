// Single source of truth for status → semantic colour. Before this,
// pipeline / applicants / talent-pool / dashboard each hand-rolled their
// own palette (indigo/cyan/sky/blue/amber/purple/fuchsia…) and disagreed
// with each other — and indigo (the brand accent) doubled as a status.
// Now every candidate status maps to one of five semantic tones, and
// indigo is reserved for actions only.

export type Tone = "neutral" | "info" | "warning" | "success" | "danger";

const TONE_BADGE: Record<Tone, string> = {
  neutral:
    "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  info: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  warning:
    "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  success:
    "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  danger: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
};

const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-slate-400",
  info: "bg-sky-500",
  warning: "bg-amber-500",
  success: "bg-emerald-500",
  danger: "bg-rose-500",
};

// Keys are lowercased + trimmed before lookup, so "Interview Scheduled",
// "interview_scheduled" (after the caller normalises underscores) and
// "interview scheduled" all resolve. Unknown statuses fall back to neutral.
const STATUS_TONE: Record<string, Tone> = {
  // early / neutral
  applied: "neutral",
  new: "neutral",
  withdrawn: "neutral",
  archived: "neutral",
  // in progress / info
  contacted: "info",
  shortlisted: "info",
  reviewing: "info",
  "in review": "info",
  // scheduled / pending action / warning
  trial: "warning",
  "trial scheduled": "warning",
  "interview scheduled": "warning",
  interview: "warning",
  interviewing: "warning",
  "on hold": "warning",
  offered: "warning",
  // success
  hired: "success",
  joined: "success",
  accepted: "success",
  selected: "success",
  // danger
  rejected: "danger",
  "no show": "danger",
  "no show for trial": "danger",
  "rejected post trial": "danger",
  declined: "danger",
};

export function statusTone(status?: string | null): Tone {
  if (!status) return "neutral";
  const key = status.toLowerCase().trim().replace(/_/g, " ");
  return STATUS_TONE[key] ?? "neutral";
}

// Pill/badge classes (add your own padding/rounding at the call site, e.g.
// `inline-flex rounded-full px-2 py-0.5 text-xs font-medium`).
export function statusBadgeClass(status?: string | null): string {
  return TONE_BADGE[statusTone(status)];
}

// Just the dot colour, for "● Status" rows.
export function statusDotClass(status?: string | null): string {
  return TONE_DOT[statusTone(status)];
}

// When you already know the tone (non-status badges).
export function toneBadgeClass(tone: Tone): string {
  return TONE_BADGE[tone];
}
export function toneDotClass(tone: Tone): string {
  return TONE_DOT[tone];
}
