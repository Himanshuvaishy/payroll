"use client";

/**
 * Light/dark theme provider for the web app.
 *
 * Stores the user's choice in localStorage under "theme" with three
 * possible values: "light", "dark", or "system". On first paint we
 * resolve "system" against `prefers-color-scheme` so the page never
 * flashes the wrong palette (handled by an inline script in
 * layout.tsx that runs before React hydrates — see the
 * ThemeBootstrapScript export below).
 *
 * Per the 2026-05-22 product call: default is **light** (opt-in dark).
 * Existing users who haven't toggled get the unchanged light UI.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type ThemeMode = "light" | "dark" | "system";

type ThemeCtx = {
  /** What the user picked. Persisted to localStorage. */
  mode: ThemeMode;
  /** What's actually rendered right now ("system" resolved to light/dark). */
  resolved: "light" | "dark";
  setMode: (m: ThemeMode) => void;
  /** Cycles light → dark → system → light. Used by the simple toggle button. */
  toggle: () => void;
};

const Ctx = createContext<ThemeCtx | null>(null);

const STORAGE_KEY = "theme";

function readStored(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const v = window.localStorage.getItem(STORAGE_KEY);
  if (v === "light" || v === "dark" || v === "system") return v;
  return "light";
}

function systemPrefersDark(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyClass(resolved: "light" | "dark") {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (resolved === "dark") root.classList.add("dark");
  else root.classList.remove("dark");
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("light");
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  // Hydrate from localStorage on mount. We never read storage during
  // SSR because window doesn't exist; the inline bootstrap script in
  // layout.tsx already applied the right class to <html> server-side,
  // so the user never sees the wrong theme even before React mounts.
  useEffect(() => {
    const m = readStored();
    setModeState(m);
    const r = m === "system" ? (systemPrefersDark() ? "dark" : "light") : m;
    setResolved(r);
    applyClass(r);
  }, []);

  // Track OS-level changes while the user is on "system".
  useEffect(() => {
    if (mode !== "system" || typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const r = mq.matches ? "dark" : "light";
      setResolved(r);
      applyClass(r);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [mode]);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, m);
    }
    const r = m === "system" ? (systemPrefersDark() ? "dark" : "light") : m;
    setResolved(r);
    applyClass(r);
  }, []);

  const toggle = useCallback(() => {
    setMode(mode === "light" ? "dark" : mode === "dark" ? "system" : "light");
  }, [mode, setMode]);

  return (
    <Ctx.Provider value={{ mode, resolved, setMode, toggle }}>
      {children}
    </Ctx.Provider>
  );
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  if (!v) {
    // Tolerant fallback so a stray useTheme() call outside the provider
    // doesn't crash the page in production. Returns a no-op shape.
    return {
      mode: "light",
      resolved: "light",
      setMode: () => {},
      toggle: () => {},
    };
  }
  return v;
}

/**
 * Inline script that runs BEFORE React hydrates. Sets the .dark class
 * on <html> based on whatever's in localStorage so there is no
 * light-to-dark flash on initial paint. Drop this into <head> via
 * dangerouslySetInnerHTML in layout.tsx.
 */
export const themeBootstrapScript = `
(function() {
  try {
    var s = localStorage.getItem('${STORAGE_KEY}');
    var sys = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var dark = s === 'dark' || (s === 'system' && sys);
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {}
})();
`;
