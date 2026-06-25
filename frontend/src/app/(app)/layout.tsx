"use client";

import { ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  Clock,
  CalendarDays,
  Wallet,
  MonitorSmartphone,
  FileText,
  Percent,
  Receipt,
  ShieldCheck,
  X,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ChevronDown,
  Building2,
  FileBadge,
  IndianRupee,
  User,
  Pencil,
  Check,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { api, setCompanySlug } from "@/lib/api";
import { useDialog } from "@/components/ui/dialog";
import { LanguageSwitcher, useT } from "@/lib/i18n";
import { NotificationBell } from "@/components/notifications";
import { ThemeToggleButton } from "@/components/theme-toggle";
import { ModeToggle } from "@/components/mode-toggle";

type ApprovalsSummary = {
  total: number;
  leaves: number;
  late_reviews: number;
  reimbursements: number;
};

// Admin / HR sidebar items. `hrSafe: true` means HR can see + open
// the link (read-only); without that flag, only admin/owner see it.
// Mutating-actions inside each page still gate on isOwner/isAdmin
// (see /admin/attendance Present/Half/Absent and /admin/approvals
// Approve/Reject buttons). Added the hrSafe split 2026-05-26 so Om
// can see team attendance + late-coming report without getting
// write authority.
const adminItems: {
  href: string;
  labelKey: string;
  Icon: LucideIcon;
  hrSafe?: boolean;
  hidden?: boolean;
}[] = [
  { href: "/admin/employees", labelKey: "nav_employees", Icon: Users, hrSafe: true },
  { href: "/admin/attendance", labelKey: "nav_daily_attendance", Icon: CalendarCheck, hrSafe: true },
  // Cross-employee late-coming report — added 2026-05-23 so owners
  // can spot chronic latecomers without drilling into 17 separate
  // employee pages. Sits between daily attendance (today-only) and
  // pay runs (monthly close) since that's the workflow order.
  { href: "/admin/late-report", labelKey: "nav_late_report", Icon: Clock, hrSafe: true },
  // /admin/leave-policy intentionally NOT hrSafe — that page has an
  // Edit modal for quotas/rules and HR shouldn't be able to open it.
  // HR sees the read-only /leave-policy in Self-Service instead;
  // same content, no edit affordance.
  { href: "/admin/leave-policy", labelKey: "nav_admin_leave_policy", Icon: CalendarDays },
  { href: "/admin/pay-runs", labelKey: "nav_pay_runs", Icon: Wallet },
  // Kiosk Devices — manage dedicated phones (e.g. "Kitchen entrance")
  // that log in via OTP on their own phone number and land on the
  // /kiosk-mode full-screen team-checkin screen. See
  // PayrollWeb.AdminDeviceController + users.kiosk_mode column.
  { href: "/admin/devices", labelKey: "nav_devices", Icon: MonitorSmartphone },
  // HR Templates — onboarding emails, trial invites, cold outreach,
  // relieving letter copy. Editable per-company. See
  // PayrollWeb.AdminTemplateController + Payroll.HR.Templates.
  { href: "/admin/templates", labelKey: "nav_templates", Icon: FileText, hrSafe: true },
  // Teams page is reachable from the Employees page header and from
  // various deep links — not rendered in the sidebar (no labelKey
  // entry in adminItems would make it appear, so we DO list it here
  // for the hrSafe redirect-allow-list and rely on the sidebar
  // renderer's check against labelKey/i18n to skip it). Marked hrSafe
  // so Om (hr) can manage teams the same way owners do — 2026-06-03.
  { href: "/admin/teams", labelKey: "nav_teams", Icon: Users, hrSafe: true, hidden: true },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { loading, me, logout } = useAuth();
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  // Persist collapsed state across reloads
  useEffect(() => {
    try {
      const saved = localStorage.getItem("sidebar_collapsed");
      if (saved === "1") setCollapsed(true);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("sidebar_collapsed", collapsed ? "1" : "0");
    } catch {}
  }, [collapsed]);

  const isAdmin = me?.role === "admin" || me?.role === "owner";
  const isOwner = me?.role === "owner";
  // HR sees a subset of admin nav (the hrSafe links) — read-only.
  // Added 2026-05-26 so Om (hr) can view team attendance + the
  // late-coming report without write authority. Action buttons on
  // those pages still gate on isAdmin/isOwner — see the page-level
  // checks for the Present/Half/Absent buttons on /admin/attendance
  // and Approve/Reject on /admin/approvals.
  const isHr = me?.role === "hr";
  const canViewAdminArea = isAdmin || isHr;

  // Approvals badge counts for the sidebar — poll every 30s like the bell.
  const [approvals, setApprovals] = useState<ApprovalsSummary | null>(null);
  useEffect(() => {
    if (!isAdmin) return;

    async function load() {
      try {
        const r = await api<{ data: ApprovalsSummary }>("/approvals/summary");
        setApprovals(r.data);
      } catch {
        /* keep last known value */
      }
    }
    void load();
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    const onFocus = () => void load();
    // Pages dispatch this event after calling /approvals/seen so the
    // red badge clears instantly rather than waiting for the next poll.
    const onApprovalsUpdated = () => void load();
    window.addEventListener("focus", onFocus);
    window.addEventListener("approvals-updated", onApprovalsUpdated);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("approvals-updated", onApprovalsUpdated);
    };
  }, [isAdmin, pathname]);

  const dailyAttendanceBadge =
    (approvals?.late_reviews ?? 0) + (approvals?.leaves ?? 0);
  const reimbursementsBadge = approvals?.reimbursements ?? 0;

  useEffect(() => {
    if (loading) return;
    if (!me) {
      router.replace("/login");
      return;
    }
    // Kiosk-mode users are dedicated devices (e.g. the kitchen
    // entrance phone). They don't see the regular dashboard or
    // sidebar — they go straight to /kiosk-mode which is a
    // full-screen team-checkin grid. See users.kiosk_mode column.
    if (me.user?.kiosk_mode) {
      router.replace("/kiosk-mode");
      return;
    }
    // HR can access HR-safe admin routes (see adminItems above);
    // anything else under /admin redirects them home. Regular
    // employees redirect on any /admin/* path.
    if (pathname.startsWith("/admin") && !canViewAdminArea) {
      router.replace("/dashboard");
    } else if (
      pathname.startsWith("/admin") &&
      isHr &&
      !isAdmin &&
      !adminItems.some(
        (item) => item.hrSafe && pathname.startsWith(item.href),
      )
    ) {
      router.replace("/dashboard");
    }
  }, [loading, me, isAdmin, isHr, canViewAdminArea, pathname, router]);

  // close drawer on route change
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  // lock body scroll when drawer open on mobile
  useEffect(() => {
    if (drawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  if (loading || !me) {
    return <div className="flex min-h-screen items-center justify-center text-slate-500 dark:text-slate-400">Loading…</div>;
  }

  if (pathname.startsWith("/admin") && !canViewAdminArea) {
    return <div className="flex min-h-screen items-center justify-center text-slate-500 dark:text-slate-400">Redirecting…</div>;
  }

  const sidebar = (mode: "drawer" | "desktop") => (
    <>
      {/* Brand — h-14 bar with a solid indigo mark, mirrors the ATS
          employer shell. Hairline border below. */}
      <div
        className={`flex h-14 shrink-0 items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 ${
          mode === "desktop" && collapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-sm font-bold text-white">
            ₹
          </span>
          {!(mode === "desktop" && collapsed) && (
            <span className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {t("appName")}
            </span>
          )}
        </Link>

        {mode === "drawer" && (
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setDrawerOpen(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Language switcher gets its own row below the brand so the
          name "Amigo's PayRoll" never truncates. Hidden on the
          collapsed desktop sidebar. */}
      {!(mode === "desktop" && collapsed) && (
        <div className="border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
          <LanguageSwitcher variant="compact" />
        </div>
      )}

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
        {isOwner || isAdmin ? (
          // Owners AND admins get the management views only — no employee
          // self-service section (My Pay / Attendance / Documents / Leave
          // Policy). A pure management login isn't on payroll, so those
          // pages are empty/irrelevant for them. Admins used to get the
          // full self-service section, which made a management-only
          // account (Arbaz) show employee nav. Himanshu 2026-06-13.
          <>
            {!(mode === "desktop" && collapsed) && <SectionLabel>{t("nav_admin_section")}</SectionLabel>}
            <NavLink href="/dashboard" label={t("nav_dashboard")} Icon={LayoutDashboard} active={pathname === "/dashboard"} collapsed={mode === "desktop" && collapsed} />
            {adminItems.filter((it) => !it.hidden).map((it) => (
              <NavLink
                key={it.href}
                href={it.href}
                label={t(it.labelKey)}
                Icon={it.Icon}
                active={pathname.startsWith(it.href)}
                collapsed={mode === "desktop" && collapsed}
                badge={it.href === "/admin/attendance" ? dailyAttendanceBadge : undefined}
              />
            ))}
            <NavLink href="/tax" label={t("nav_tax")} Icon={Percent} active={pathname === "/tax"} collapsed={mode === "desktop" && collapsed} />
            <NavLink
              href="/reimbursements"
              label={t("nav_reimbursements")}
              Icon={Receipt}
              active={pathname === "/reimbursements"}
              collapsed={mode === "desktop" && collapsed}
              badge={reimbursementsBadge}
            />
            <NavLink href="/compliance" label={t("nav_compliance")} Icon={ShieldCheck} active={pathname === "/compliance"} collapsed={mode === "desktop" && collapsed} />
          </>
        ) : isHr ? (
          // HR — minimal self-service (matches the kitchen-staff
          // sidebar per Shashank's 2026-05-26 feedback that HR was
          // showing too many items), plus the read-only subset of
          // admin links (hrSafe=true). Action buttons on those
          // pages are gated by isAdmin so HR sees data but can't
          // approve / reject / mark / edit.
          <>
            {!(mode === "desktop" && collapsed) && <SectionLabel>{t("nav_self_service")}</SectionLabel>}
            <NavLink
              href="/dashboard"
              label={t("nav_dashboard")}
              Icon={LayoutDashboard}
              active={pathname === "/dashboard"}
              collapsed={mode === "desktop" && collapsed}
            />
            <NavLink
              href="/attendance"
              label={t("nav_attendance")}
              Icon={Clock}
              active={pathname === "/attendance"}
              collapsed={mode === "desktop" && collapsed}
            />
            <NavLink
              href="/reimbursements"
              label={t("nav_reimbursements")}
              Icon={Receipt}
              active={pathname === "/reimbursements"}
              collapsed={mode === "desktop" && collapsed}
              badge={reimbursementsBadge}
            />

            {!(mode === "desktop" && collapsed) && (
              <SectionLabel className="mt-6">{t("nav_hr_section")}</SectionLabel>
            )}
            {adminItems
              .filter((it) => it.hrSafe && !it.hidden)
              .map((it) => (
                <NavLink
                  key={it.href}
                  href={it.href}
                  label={t(it.labelKey)}
                  Icon={it.Icon}
                  active={pathname.startsWith(it.href)}
                  badge={it.href === "/admin/attendance" ? dailyAttendanceBadge : undefined}
                />
              ))}
          </>
        ) : (
          // Plain employee — minimal sidebar: Dashboard + Attendance +
          // Reimbursements. Per Divya's request kitchen staff don't need
          // My Pay / Tax / Compliance / Documents in the sidebar; they
          // reach those via the avatar dropdown when relevant.
          // Reimbursements is the exception — every employee can file a
          // claim, so it lives in the sidebar.
          <>
            {!(mode === "desktop" && collapsed) && <SectionLabel>{t("nav_self_service")}</SectionLabel>}
            <NavLink
              href="/dashboard"
              label={t("nav_dashboard")}
              Icon={LayoutDashboard}
              active={pathname === "/dashboard"}
              collapsed={mode === "desktop" && collapsed}
            />
            <NavLink
              href="/attendance"
              label={t("nav_attendance")}
              Icon={Clock}
              active={pathname === "/attendance"}
              collapsed={mode === "desktop" && collapsed}
            />
            <NavLink
              href="/reimbursements"
              label={t("nav_reimbursements")}
              Icon={Receipt}
              active={pathname === "/reimbursements"}
              collapsed={mode === "desktop" && collapsed}
              badge={reimbursementsBadge}
            />
          </>
        )}
      </nav>

      <div className="border-t border-slate-200 dark:border-slate-800 px-3 py-3 text-xs text-slate-500 dark:text-slate-400">
        {mode === "desktop" && collapsed ? (
          <div className="flex flex-col items-center gap-2">
            <Link
              href="/profile"
              title={`${me.user.name} — edit profile`}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {me.user.name.charAt(0).toUpperCase()}
            </Link>
            <button
              onClick={logout}
              aria-label={t("sign_out")}
              title={t("sign_out")}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-slate-800"
            >
              <LogOut className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        ) : (
          <>
            <Link
              href="/profile"
              className="-mx-1 block rounded-md px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              <div className="font-medium text-slate-800 dark:text-slate-200">{me.user.name}</div>
              <div className="truncate text-[11px]">
                {me.user.email || me.user.phone || "Edit profile"}
              </div>
            </Link>
            <div className="mt-1 flex items-center justify-between px-1">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${
                  me.role === "owner"
                    ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                    : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                }`}
              >
                {me.role === "owner" ? "Owner" : me.role}
              </span>
              <button
                onClick={logout}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
                {t("sign_out")}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Desktop sidebar — only on lg (≥1024px). Below that, use the drawer. */}
      <aside
        className={`hidden lg:flex flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 transition-[width] duration-200 ${
          collapsed ? "w-16" : "w-60"
        }`}
      >
        {sidebar("desktop")}
      </aside>

      {/* Mobile + tablet drawer + backdrop */}
      {drawerOpen && (
        <button
          aria-label="Close menu"
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm lg:hidden"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 transition-transform duration-200 lg:hidden ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {sidebar("drawer")}
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        <header className="sticky top-0 z-30 flex h-14 items-center border-b border-slate-200 bg-white/80 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80 sm:px-6">
          <div className="flex w-full items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {/* Mobile / tablet: open drawer */}
              <button
                aria-label="Open menu"
                onClick={() => setDrawerOpen(true)}
                className="lg:hidden -ml-1 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800"
              >
                <Menu className="h-5 w-5" strokeWidth={2} />
              </button>

              {/* Desktop: collapse / expand sidebar */}
              <button
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => setCollapsed((v) => !v)}
                className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" strokeWidth={2} />
                ) : (
                  <PanelLeftClose className="h-4 w-4" strokeWidth={2} />
                )}
              </button>

              <CompanySwitcher />

              {/* Current page title — visible on mobile only */}
              <span className="lg:hidden text-sm font-medium text-slate-700 dark:text-slate-300 truncate">
                {pageTitleFor(pathname, t)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* ATS toggle pill — switches between /admin/* (payroll)
                  and /ats/* (applicant tracker). Only admins/owners/HR
                  see this (the ATS surface is recruiter-only). Regular
                  employees aren't shown the pill at all. Hidden on
                  mobile to save space. Per Himanshu 2026-06-08 —
                  employee side shouldn't expose the ATS toggle. */}
              {(isAdmin || me?.role === "hr") && (
                <div className="hidden sm:block">
                  <ModeToggle />
                </div>
              )}
              <ThemeToggleButton />
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
        </header>
        <div className="flex-1 p-4 sm:p-6">{children}</div>
      </main>
    </div>
  );
}

/**
 * Resize a user-picked image down to `maxSide` px on its longest edge
 * and re-encode it as JPEG at `quality` (0..1). Returns a File whose
 * size is typically 30-80 KB regardless of the source.
 *
 * Why this exists: previously we sent the raw camera roll image, which
 * is routinely 5-12 MB. nginx's 8 MB body limit (and the backend's 5
 * MB avatar cap) silently rejected large uploads, so the user saw
 * "Uploading…" forever. Downscaling here is cheaper than bumping both
 * limits and saves bandwidth.
 */
async function downscaleImage(
  file: File,
  maxSide: number,
  quality: number
): Promise<File> {
  // Use createImageBitmap when available (fast, off-main-thread) and
  // fall back to <img> for older browsers. Both yield drawable sources.
  const bitmap: ImageBitmap | HTMLImageElement = await (typeof createImageBitmap !== "undefined"
    ? createImageBitmap(file)
    : new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Could not read image"));
        img.src = URL.createObjectURL(file);
      }));

  const w = (bitmap as ImageBitmap).width || (bitmap as HTMLImageElement).naturalWidth;
  const h = (bitmap as ImageBitmap).height || (bitmap as HTMLImageElement).naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D not available");
  ctx.drawImage(bitmap as CanvasImageSource, 0, 0, targetW, targetH);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  );
  if (!blob) throw new Error("Could not encode image");

  // Keep the file extension consistent with the new MIME type so the
  // backend's content-type sniff continues to work.
  const baseName = file.name.replace(/\.[^.]+$/, "") || "avatar";
  return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
}

// Avatar in the top header. Click → dropdown opens with a large picture
// preview. Click the picture inside the dropdown → opens the OS file picker
// to upload a new avatar (uploaded immediately).
function UserMenu() {
  const { me, logout, refresh } = useAuth();
  const { t } = useT();
  const { confirm } = useDialog();
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  // After a successful upload we briefly show a small check badge in
  // the bottom-right corner of the avatar — confirms the change
  // without hiding the picture itself. Bumped counter cache-busts
  // the <img> src so Chrome re-downloads the saved picture.
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [avatarBust, setAvatarBust] = useState(0);
  // Object-URL preview of the file the user just picked. Shown
  // immediately (before the upload finishes) AND held through the
  // success window so the avatar is never blank during the
  // re-fetch from server. Cleared once the server URL has caught up.
  const [localPreview, setLocalPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-user-menu]")) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  if (!me) return null;

  const initials = me.user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const isAdmin = me.role === "admin" || me.role === "owner";
  // Cache-bust the avatar URL after each successful upload so Chrome
  // doesn't serve the previous cached image at a new path. Without
  // this, repeated uploads were succeeding server-side (200 OK in
  // <15ms per backend logs) but the picture looked unchanged.
  const avatarBaseUrl = me.user.avatar_url ?? null;
  const serverAvatarUrl = avatarBaseUrl
    ? avatarBust > 0
      ? `${avatarBaseUrl}${avatarBaseUrl.includes("?") ? "&" : "?"}v=${avatarBust}`
      : avatarBaseUrl
    : null;
  // Display priority: local file preview (during/just-after upload)
  // → cache-busted server URL → initials fallback. This guarantees
  // the user always sees an image, never a white gap while Chrome
  // re-fetches the new server URL.
  const avatarUrl = localPreview ?? serverAvatarUrl;

  async function onPickFile(file: File) {
    // Show the picked file IMMEDIATELY via an object URL — no waiting
    // for the upload to finish. Old preview revoked first to avoid
    // leaks.
    setLocalPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setUploading(true);
    setUploadErr(null);
    setUploadSuccess(false);
    try {
      // Phone photos straight from the camera roll are 5-12 MB. The
      // backend caps avatars at 5 MB and nginx in front of it has its
      // own request-body limit — both routinely reject raw selfies,
      // which used to look like a silent hang to the user. Downscale
      // to 512px JPEG (~80% quality) client-side first: a profile
      // avatar never needs more than that.
      const resized = await downscaleImage(file, 512, 0.82);
      const fd = new FormData();
      fd.append("avatar", resized, resized.name);
      await api("/me/avatar", { method: "POST", body: fd });
      await refresh();
      setAvatarBust(Date.now());
      setUploadSuccess(true);
      // Hold the local preview for the duration of the success badge,
      // then swap to the server URL (cache-busted) once Chrome has had
      // time to fetch it. 1.6s is enough for the success flash while
      // keeping the swap-over snappy.
      window.setTimeout(() => {
        setUploadSuccess(false);
        setLocalPreview((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
      }, 1600);
    } catch (e) {
      setUploadErr(e instanceof Error ? e.message : "Upload failed");
      // Failed upload — drop the local preview so the avatar reverts
      // to whatever the server still has.
      setLocalPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    } finally {
      setUploading(false);
    }
  }

  // Clear the user's avatar back to default initials. Reuses the
  // "uploading" spinner so the corner feedback is consistent.
  async function onRemoveAvatar() {
    if (
      !(await confirm({
        title: "Remove your profile photo?",
        body: "You can always upload a new one later.",
        confirmLabel: "Remove",
        tone: "danger",
      }))
    )
      return;
    setUploading(true);
    setUploadErr(null);
    setUploadSuccess(false);
    // Clear any stale local preview so we don't keep showing the
    // just-picked file after a remove.
    setLocalPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    try {
      await api("/me/avatar", { method: "DELETE" });
      await refresh();
      setAvatarBust(Date.now());
    } catch (e) {
      setUploadErr(e instanceof Error ? e.message : "Could not remove photo");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="relative" data-user-menu>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account menu"
        title={me.user.name}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950 text-xs font-semibold text-indigo-700 dark:text-indigo-300 ring-1 ring-slate-200 dark:ring-slate-800 transition hover:bg-indigo-200"
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt={me.user.name}
            className="h-full w-full object-cover"
          />
        ) : (
          <span>{initials || "?"}</span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg"
        >
          {/* Large avatar preview at the top — click to upload a new picture */}
          <div className="flex flex-col items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-4 py-5">
            <label
              className="group relative h-24 w-24 cursor-pointer overflow-hidden rounded-full ring-2 ring-white shadow-sm"
              title="Click to change your profile picture"
            >
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarUrl}
                  alt={me.user.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-indigo-100 dark:bg-indigo-950 text-2xl font-semibold text-indigo-700 dark:text-indigo-300">
                  {initials || "?"}
                </div>
              )}

              {/* Hover-only "Edit" hint — invisible during upload
                  and right after, so the new photo stays visible. */}
              <span
                aria-hidden
                className={`pointer-events-none absolute inset-0 flex items-end justify-center gap-1 bg-black/40 pb-2 text-[11px] font-medium text-white transition-opacity ${
                  uploading || uploadSuccess ? "opacity-0" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <Pencil className="h-3.5 w-3.5" strokeWidth={2} /> Edit
              </span>

              {/* Uploading spinner — sits in the bottom-right corner so
                  the picture stays fully visible. */}
              {uploading && (
                <span
                  aria-label="Uploading"
                  className="pointer-events-none absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-indigo-600 text-white shadow ring-2 ring-white"
                >
                  <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                </span>
              )}

              {/* Success badge — small green check in the bottom-right
                  for a beat so confirmation is visible WITHOUT hiding
                  the freshly-saved picture. */}
              {!uploading && uploadSuccess && (
                <span
                  aria-label="Saved"
                  className="pointer-events-none absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow ring-2 ring-white animate-[ping_1s_ease-out_1]"
                  style={{ animationFillMode: "both" }}
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
              )}
              {/* Stable, non-pinging copy of the check that stays visible
                  even while the ping animation runs above it. */}
              {!uploading && uploadSuccess && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow ring-2 ring-white"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={2} />
                </span>
              )}

              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onPickFile(f);
                  e.target.value = ""; // allow re-selecting same file
                }}
              />
            </label>

            <div className="min-w-0 text-center">
              <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                {me.user.name}
              </div>
              <div className="truncate text-[11px] text-slate-600 dark:text-slate-400">
                {me.user.email || me.user.phone || "—"}
              </div>
              <div className="mt-1.5 flex items-center justify-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] uppercase tracking-wider ${
                    me.role === "owner"
                      ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300"
                      : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {me.role === "owner" ? "Owner" : me.role}
                </span>
                {me.company?.name && (
                  <span className="truncate text-[11px] text-slate-500">
                    · {me.company.name}
                  </span>
                )}
              </div>
              {/* "Remove photo" — shown only when an avatar is set so
                  the user can revert to initials. Local preview is
                  also cleared so the dropdown updates immediately. */}
              {avatarBaseUrl && !uploading && (
                <button
                  type="button"
                  onClick={onRemoveAvatar}
                  className="mt-2 text-[11px] text-rose-600 dark:text-rose-400 hover:text-rose-700 hover:underline"
                >
                  Remove photo
                </button>
              )}
              {uploadErr && (
                <div className="mt-2 text-[11px] text-rose-600 dark:text-rose-400">{uploadErr}</div>
              )}
            </div>
          </div>

          {/* Menu items — alphabetical (Sign out kept at the bottom
              below the divider since it's destructive). */}
          <nav className="py-1 text-[13px]">
            {isAdmin && (
              <Link
                href="/admin/company"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                role="menuitem"
              >
                <Building2 className="h-4 w-4 text-slate-400" strokeWidth={2} /> Company settings
              </Link>
            )}
            <Link
              href="/documents"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              role="menuitem"
            >
              <FileBadge className="h-4 w-4 text-slate-400" strokeWidth={2} /> Documents
            </Link>
            <Link
              href="/my-pay"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              role="menuitem"
            >
              <IndianRupee className="h-4 w-4 text-slate-400" strokeWidth={2} /> My pay
            </Link>
            <Link
              href="/profile"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              role="menuitem"
            >
              <User className="h-4 w-4 text-slate-400" strokeWidth={2} /> Your profile
            </Link>
          </nav>

          <div className="border-t border-slate-200 dark:border-slate-800 py-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                logout();
              }}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              role="menuitem"
            >
              <LogOut className="h-4 w-4" strokeWidth={2} /> {t("sign_out")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function NavLink({
  href,
  label,
  Icon,
  active,
  collapsed,
  badge,
}: {
  href: string;
  label: string;
  Icon: LucideIcon;
  active: boolean;
  collapsed?: boolean;
  badge?: number;
}) {
  const showBadge = typeof badge === "number" && badge > 0;
  const badgeText = showBadge ? (badge! > 99 ? "99+" : String(badge)) : "";

  return (
    <Link
      href={href}
      title={collapsed ? `${label}${showBadge ? ` (${badgeText})` : ""}` : undefined}
      className={`relative flex items-center gap-2.5 rounded-md text-[13px] transition ${
        collapsed ? "justify-center px-2 py-2" : "px-2.5 py-1.5"
      } ${
        active
          ? "bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-white"
          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-200"
      }`}
    >
      <span className="relative shrink-0">
        <Icon
          className={`h-4 w-4 ${active ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400 dark:text-slate-500"}`}
          strokeWidth={2}
        />
        {collapsed && showBadge && (
          <span
            aria-label={`${badgeText} pending`}
            className="absolute -right-2 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-semibold leading-none text-white"
          >
            {badgeText}
          </span>
        )}
      </span>
      {!collapsed && (
        <>
          <span className="truncate">{label}</span>
          {showBadge && (
            <span className="ml-auto inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10px] font-semibold leading-none text-white">
              {badgeText}
            </span>
          )}
        </>
      )}
    </Link>
  );
}

function pageTitleFor(pathname: string, t: (k: string) => string): string {
  if (pathname === "/dashboard") return t("nav_dashboard");
  if (pathname.startsWith("/my-pay")) return t("nav_my_pay");
  if (pathname.startsWith("/admin/employees")) return t("nav_employees");
  if (pathname.startsWith("/admin/attendance")) return t("nav_daily_attendance");
  if (pathname.startsWith("/admin/pay-runs")) return t("nav_pay_runs");
  if (pathname.startsWith("/attendance")) return t("nav_attendance");
  if (pathname.startsWith("/reimbursements")) return t("nav_reimbursements");
  if (pathname.startsWith("/tax")) return t("nav_tax");
  if (pathname.startsWith("/compliance")) return t("nav_compliance");
  if (pathname.startsWith("/documents")) return t("nav_documents");
  return "";
}

function CompanySwitcher() {
  const { me, refresh } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (!me) return null;
  const memberships = me.memberships || [];
  const multi = memberships.length > 1;

  async function pick(slug: string) {
    setCompanySlug(slug);
    setOpen(false);
    await refresh();
    router.refresh();
  }

  return (
    <div className="relative min-w-0">
      <button
        onClick={() => multi && setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition min-w-0 ${
          multi ? "hover:bg-slate-100 dark:hover:bg-slate-800" : "cursor-default"
        }`}
      >
        <span className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[40vw] sm:max-w-none">{me.company.name}</span>
        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
          {me.company.currency}
        </span>
        {multi && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} />}
      </button>

      {open && multi && (
        <div className="absolute left-0 top-full z-10 mt-1 w-72 max-w-[85vw] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
          <div className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Switch company
          </div>
          {memberships.map((m) => (
            <button
              key={m.company.id}
              onClick={() => pick(m.company.slug)}
              className={`flex w-full items-center justify-between px-3 py-2 text-left text-[13px] transition hover:bg-slate-50 dark:hover:bg-slate-800 ${
                m.company.id === me.company.id ? "bg-white dark:bg-slate-900" : ""
              }`}
            >
              <span className="min-w-0">
                <div className="text-slate-800 dark:text-slate-200 truncate">{m.company.name}</div>
                <div className="text-xs text-slate-500 truncate">{m.company.slug}</div>
              </span>
              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                {m.role}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SectionLabel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 ${className}`}>
      {children}
    </div>
  );
}

// ThemeToggleButton extracted to @/components/theme-toggle so the
// landing / sign-in / sign-up pages (outside (app)/layout) can use
// the same control. Imported at the top of this file.
