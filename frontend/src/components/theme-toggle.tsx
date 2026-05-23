"use client";

import { useEffect, useState } from "react";
import { useTheme } from "@/lib/theme";

/**
 * Header-bar button that cycles light → dark → system → light. Shows
 * an icon for the CURRENT resolved theme (sun on light, moon on dark)
 * with a small "A" hint when the user is on "system" mode.
 *
 * Lives outside the app shell so it can also be dropped on the
 * landing / sign-in / sign-up / forgot-password pages — those routes
 * don't include (app)/layout.tsx where the original copy lived.
 */
export function ThemeToggleButton() {
  const { mode, resolved, toggle } = useTheme();
  // Hydration-safe: the bootstrap script in layout.tsx applies the
  // .dark class to <html> BEFORE React hydrates, so on first paint
  // we don't actually know which icon to render. Default to the
  // light-mode icon SSR-side and let the client paint the right one
  // once mounted to avoid a class-mismatch warning.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const showDarkIcon = mounted && resolved === "dark";
  const title =
    mode === "system"
      ? `Theme: system (currently ${resolved})`
      : `Theme: ${mode}`;
  return (
    <button
      type="button"
      onClick={toggle}
      title={title}
      aria-label="Toggle theme"
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-800 dark:hover:text-slate-200 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100"
    >
      {showDarkIcon ? (
        /* moon */
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden>
          <path
            d="M16 11.5A6.5 6.5 0 1 1 8.5 4a5.5 5.5 0 0 0 7.5 7.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        /* sun */
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden>
          <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M10 2v2M10 16v2M2 10h2M16 10h2M4.5 4.5l1.4 1.4M14.1 14.1l1.4 1.4M4.5 15.5l1.4-1.4M14.1 5.9l1.4-1.4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      )}
      {mode === "system" && (
        <span
          aria-hidden
          className="absolute -bottom-0.5 -right-0.5 rounded bg-slate-200 px-1 text-[8px] font-semibold leading-3 text-slate-700 dark:text-slate-300 dark:bg-slate-700 dark:text-slate-200"
        >
          A
        </span>
      )}
    </button>
  );
}
