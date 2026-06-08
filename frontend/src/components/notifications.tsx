"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { formatIndianDate } from "@/lib/dates";

type Notif = {
  id: number;
  type: string;
  title: string;
  body: string;
  data: Record<string, string>;
  read_at: string | null;
  inserted_at: string;
};

// Stash the user's original document title so we can restore it when
// the unread count drops to zero. The title-prefix logic (e.g.
// "(3) • Amigo PayRoll · Dashboard") is the cheapest possible "hey,
// look at me" signal for an admin who keeps the payroll tab open
// behind other windows.
let ORIGINAL_TITLE: string | null = null;

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notif[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const seenIds = useRef<Set<number>>(new Set());
  const isFirstLoad = useRef(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  async function load() {
    try {
      const r = await api<{ data: Notif[]; unread_count: number }>("/notifications");
      setItems(r.data);
      setUnread(r.unread_count);

      // For each genuinely new (unseen) unread, fire BOTH a styled
      // toast (visible when the tab is active) AND a Browser
      // Notification (chimes + lock-screen when the tab is in the
      // background). Belt-and-suspenders so a web-only admin like
      // Divya — who keeps the dashboard open in a pinned tab while
      // working in WhatsApp / Excel — actually sees the alert without
      // depending on her glancing at the bell badge.
      if (!isFirstLoad.current) {
        const newOnes = r.data.filter(
          (n) => !n.read_at && !seenIds.current.has(n.id)
        );
        for (const n of newOnes) {
          toastNotification(n);
          browserNotify(n);
        }
      }
      r.data.forEach((n) => seenIds.current.add(n.id));
      isFirstLoad.current = false;
    } catch {
      // silent — auth errors will be handled globally
    }
  }

  useEffect(() => {
    void load();
    // Ask for OS notification permission once on mount. Browsers
    // require the prompt to be triggered by a user gesture in many
    // contexts, but this implicit grant works in most modern desktops
    // when the user has already authenticated into the app.
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        // Don't await — non-blocking. The user can grant or deny;
        // we don't gate the bell on it.
        Notification.requestPermission().catch(() => {});
      }
    }

    // Poll every 20s (down from 30s) when tab is visible. Web users
    // expect near-real-time updates and 20s keeps a clean balance
    // between server load and latency. Tab-hidden stays unchanged
    // because document.hidden short-circuits the call.
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 20_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Reflect the unread count in the browser tab title so an admin
  // working in another tab/window glances at their tab strip and
  // sees "(3) • …" immediately. Restored to the original title when
  // unread drops to zero.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (ORIGINAL_TITLE === null) ORIGINAL_TITLE = document.title.replace(/^\(\d+\)\s+•\s+/, "");

    if (unread > 0) {
      const prefix = `(${unread > 99 ? "99+" : unread}) • `;
      const base = (ORIGINAL_TITLE || document.title).replace(/^\(\d+\)\s+•\s+/, "");
      if (!document.title.startsWith(prefix)) {
        document.title = prefix + base;
      }
    } else if (ORIGINAL_TITLE) {
      document.title = ORIGINAL_TITLE;
    }
  }, [unread]);

  // close dropdown when clicking outside
  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  async function markRead(id: number) {
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)));
    setUnread((u) => Math.max(0, u - 1));
    try {
      await api(`/notifications/${id}/read`, { method: "POST", body: {} });
    } catch {
      void load();
    }
  }

  async function markAllRead() {
    setLoading(true);
    setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    setUnread(0);
    try {
      await api("/notifications/read-all", { method: "POST", body: {} });
    } catch {
      void load();
    } finally {
      setLoading(false);
    }
  }

  function actionHrefFor(n: Notif): string | null {
    // Backend now ships an explicit "link" in data when there's a target page.
    if (n.data?.link) return n.data.link;
    if (n.data?.employee_id) return `/admin/employees/${n.data.employee_id}`;
    if (n.type.startsWith("leave_request")) return "/attendance";
    return null;
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 px-4 py-2">
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">Notifications</span>
            {unread > 0 && (
              <button
                onClick={markAllRead}
                disabled={loading}
                className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
              >
                Mark all read
              </button>
            )}
          </div>

          <ul className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <li className="px-4 py-6 text-center text-xs text-slate-500">
                No notifications yet.
              </li>
            ) : (
              items.map((n) => {
                const href = actionHrefFor(n);
                const isUnread = !n.read_at;
                const inner = (
                  <div
                    className={`block border-b border-slate-200/60 px-4 py-3 last:border-0 ${
                      isUnread ? "bg-indigo-50 dark:bg-indigo-950/40" : ""
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {isUnread && (
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{n.title}</div>
                        {n.body && (
                          <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-3">{n.body}</div>
                        )}
                        <div className="mt-1 text-[10px] uppercase tracking-wider text-slate-500">
                          {timeAgo(n.inserted_at)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
                return (
                  <li key={n.id}>
                    {href ? (
                      <Link
                        href={href}
                        onClick={() => {
                          if (isUnread) void markRead(n.id);
                          setOpen(false);
                        }}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => isUnread && markRead(n.id)}
                        className="w-full text-left"
                      >
                        {inner}
                      </button>
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------- Toast ----------------

function toastNotification(n: Notif) {
  if (typeof document === "undefined") return;

  const root = ensureToastRoot();

  const card = document.createElement("div");
  card.className =
    "pointer-events-auto w-80 max-w-[90vw] overflow-hidden rounded-xl border border-indigo-700 bg-white dark:bg-slate-800 shadow-2xl";
  card.style.opacity = "0";
  card.style.transform = "translateY(8px)";
  card.style.transition = "opacity 200ms ease, transform 200ms ease";

  const html = `
    <div class="flex items-start gap-2 border-b border-slate-200/60 px-4 py-3">
      <span class="mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-950 text-base">🔔</span>
      <div class="min-w-0 flex-1">
        <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">${escapeHtml(n.title)}</div>
        ${n.body ? `<div class="mt-0.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-3">${escapeHtml(n.body)}</div>` : ""}
      </div>
      <button type="button" class="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200" aria-label="Dismiss">✕</button>
    </div>
  `;
  card.innerHTML = html;

  card.querySelector("button")?.addEventListener("click", () => removeCard(card));

  root.appendChild(card);

  // animate in
  requestAnimationFrame(() => {
    card.style.opacity = "1";
    card.style.transform = "translateY(0)";
  });

  // auto-dismiss after 6s
  window.setTimeout(() => removeCard(card), 6000);
}

function removeCard(card: HTMLElement) {
  card.style.opacity = "0";
  card.style.transform = "translateY(8px)";
  window.setTimeout(() => card.remove(), 220);
}

function ensureToastRoot() {
  let root = document.getElementById("amigo-toast-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "amigo-toast-root";
    root.className =
      "pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col items-end gap-2";
    document.body.appendChild(root);
  }
  return root;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Fire a native OS notification when the browser supports it AND the
// user has granted permission. No-op when the tab is currently
// focused (we already show the inline toast in that case — double
// notifications are annoying). Best-effort: caught + ignored if any
// browser/OS combination throws (Safari's PWA constraints, for
// example).
function browserNotify(n: Notif) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  // When the tab is focused the toast handles it. Native notif only
  // when the tab is hidden/background so the admin actually sees it.
  if (typeof document !== "undefined" && !document.hidden) return;

  try {
    const notif = new Notification(n.title || "Amigo PayRoll", {
      body: (n.body || "").slice(0, 200),
      // /favicon.ico is served at the root by Next public/. Using the
      // app icon makes the desktop notification recognizable as
      // Amigo PayRoll at a glance.
      icon: "/favicon.ico",
      // Coalesce repeated alerts of the same type — without a tag,
      // back-to-back leave applications would stack. With it, the new
      // one replaces the prior visible toast.
      tag: `amigo-${n.type}-${n.id}`,
      // Default: requireInteraction false → auto-dismiss. Good. Don't
      // turn it on; we don't want stuck notifications cluttering the
      // desktop.
    });

    // Clicking the OS notification brings the tab to focus + jumps to
    // the relevant page (same logic as the bell-dropdown row click).
    notif.onclick = () => {
      try {
        window.focus();
        const link =
          (n.data && (n.data as Record<string, string>).link) ||
          (n.data?.employee_id ? `/admin/employees/${n.data.employee_id}` : "/dashboard");
        if (typeof window !== "undefined") window.location.href = link;
      } catch {
        // ignore
      }
    };
  } catch {
    // Some browsers throw inside Notification constructor (private
    // mode, restrictive site permissions). Silent fallback — the
    // toast still fires when the tab is focused.
  }
}

function timeAgo(iso: string) {
  const ts = new Date(iso).getTime();
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return formatIndianDate(iso);
}
