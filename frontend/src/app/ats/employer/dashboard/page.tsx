"use client";

// ATS Dashboard REMOVED per Himanshu 2026-06-10: "remove dashboard from
// ats but keep it in memory — when I ask, implement again."
//
// The full 518-line implementation is preserved in git at commit
// ad187d2 — restore with:
//   git show ad187d2:frontend/src/app/ats/employer/dashboard/page.tsx \
//     > frontend/src/app/ats/employer/dashboard/page.tsx
// then re-add the nav item in ../layout.tsx and point ModeToggle's
// post-handoff push back to /ats/employer/dashboard.
//
// What it contained: stats tiles, 4 quick-action cards (Post a job /
// Review applicants / Schedule interview / Public job board), and the
// 10 Pipeline stage chips with live counts (Applied → Blacklisted)
// each deep-linking to /ats/employer/pipeline?stage=X.
//
// This stub keeps old bookmarks + the route alive by bouncing to
// Pipeline (the new ATS landing page).
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function AtsDashboardRemoved() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/ats/employer/pipeline");
  }, [router]);

  return null;
}
