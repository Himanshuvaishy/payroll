import { ReactNode } from "react";

/**
 * Standard top-of-page header used across the app shell.
 *
 * Renders:
 *   • a small indigo gradient accent bar (hidden on mobile to keep the
 *     title tight at narrow widths)
 *   • the title as a semibold H1
 *   • an optional one-line subtitle
 *   • optional `right` children — action buttons, filters, status
 *     pills — laid out on the same row at sm+ and wrapped underneath
 *     at mobile so they never push the title off-screen.
 *
 * Locks in the polish vocabulary used on /dashboard /attendance
 * /admin/approvals /admin/employees so every page reads identically:
 *
 *   ▌ Page title
 *   │ One-line description of what this page is about.
 */
export function PageHeader({
  title,
  subtitle,
  right,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0">
        <span
          aria-hidden
          className="mt-1.5 hidden h-6 w-1.5 shrink-0 rounded-full bg-gradient-to-b from-indigo-500 to-indigo-300 sm:block"
        />
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {right && <div className="shrink-0 flex flex-wrap gap-2">{right}</div>}
    </div>
  );
}
