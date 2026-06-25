# Amigo PayRoll + ATS

A combined HR platform for restaurants — **attendance, leave, payroll**, and an
**Applicant Tracking System (ATS)** — running in production for **The Salad House**
at **[payroll.amigo.gg](https://payroll.amigo.gg)** (+ an Android app on Google Play).

This README is the onboarding map: what the system is, how it's laid out, the
conventions that aren't obvious from the code, how to run it, and how it deploys.

---

## 1. What it is

One multi-tenant app with two halves that share a database:

- **PayRoll / HR** (`Payroll.*`) — employees, daily attendance (selfie + GPS
  check-in, kiosk mode, roll-call), leave, shifts, salary, pay-runs, payslips,
  reports.
- **ATS** (`Thn.*`, tables prefixed `thn_`) — job postings, candidate pipeline,
  interviews, institutes (colleges) directory, WhatsApp templates, employer pages.

A single company (org) has many **users**; each user has a **membership** with a
role. Everything is scoped by `company_id` for multi-tenant isolation.

---

## 2. Tech stack

| Layer     | Tech |
|-----------|------|
| Backend / API | **Elixir / Phoenix 1.8** (`backend/`) — JSON API under `/api/v1` |
| Frontend  | **Next.js 16 (App Router, Turbopack), React, Tailwind** (`frontend/`) |
| Mobile    | **Flutter** (`mobile/`) — employee check-in app |
| Database  | **PostgreSQL** (DigitalOcean managed) via Ecto |
| Storage   | **DigitalOcean Spaces** (S3-compatible) for selfies |
| Push/SMS  | Firebase (push), Twilio (SMS), WhatsApp templates |

---

## 3. Repo layout

```
backend/      Phoenix API
  lib/payroll/        HR/payroll domain (Attendance, HR, Payroll, Dashboard, ...)
  lib/payroll_web/    controllers + router (the JSON API)
  lib/thn/            ATS domain
  lib/thn_web/        ATS controllers
  priv/repo/          migrations + seeds
  scripts/            one-off maintenance/seed scripts
frontend/     Next.js app
  src/app/(app)/      authenticated PayRoll/HR pages (admin/* , attendance, ...)
  src/app/ats/        ATS pages (employer/* , jobs, ...)
  src/components/, src/lib/
mobile/       Flutter employee app
docs/         FIREBASE_SETUP.md, etc.
*.exs (root)  ad-hoc data scripts run against prod via the release
```

---

## 4. Roles & permissions (read this first)

Roles live on the **membership** (`membership.role`), surfaced through
`Payroll.Scope`:

- `Scope.admin?` → role in `["owner", "admin"]` — gates almost all **writes**
  (incl. salary/payroll).
- `Scope.viewer?` → role in `["owner", "admin", "hr"]` — gates **reads** of
  team-wide data **and** the surgical HR write grants (mark attendance, upload
  docs, approve leave, etc.). HR (`hr`) is otherwise read-only.
- `Scope.owner?` → `owner` only — a few owner-specific views.

**Pattern:** to give HR one extra write power, gate that single endpoint on
`viewer?` (not `admin?`) with a company guard — don't promote HR to admin
(admin exposes salary). ⚠️ The **`owner` role is excluded from the attendance
roll-call + reports** (so a pure owner isn't tracked as staff) — give a working
employee `admin`, not `owner`, if they must still appear in attendance.

---

## 5. Feature domains

- **Attendance** — employees check in/out with a selfie + GPS (or via a shared
  **kiosk** device). Admin sees a per-shift **roll-call** (`/admin/attendance`)
  to mark Present / Half / Absent, fix times, or clear a wrong mark. Per-employee
  history + an editable **Preview** (with PDF export) live on the employee page
  and the attendance report.
- **Leave** — employees apply; owner/admin approve (HR can approve, not reject).
  Leave days are **working-day units** (see §6).
- **Shifts** — Kitchen AM (`morning`), Kitchen PM (`evening`), Tech, Ops, plus
  one-day event shifts. Per-day **shift overrides**. Weekly-off defaults to Sunday.
- **Payroll** — salary structures, pay-runs, payslips. (Loss-of-Pay is currently
  **intentionally disabled** end-to-end.)
- **ATS** — jobs (public apply + AI autofill), candidate pipeline, interviews,
  institutes directory, WhatsApp templates, company/team pages.
- **Notifications** — daily birthday greetings (DOB read from PAN/Aadhaar),
  forgot-to-check-out reminders, late-check-in admin alerts.

---

## 6. Key business rules (easy to get wrong)

- **Working days exclude weekly-offs (Sunday) + company holidays.** Leave/absence
  counts are in working-day units, not calendar days.
- **Leave counting is de-duped:** overlapping leave requests (e.g. an admin-marked
  single day that also falls inside a wider leave) count a date **once**. A
  single-date 0.5-day leave counts as a half.
- **Half-day attendance logs add 0.5** to total leaves when the date isn't already
  a leave day.
- **One source of truth:** `Payroll.Attendance.employee_leave_days/4` (built on
  `build_leave_coverage/5`) is used by **both** the attendance summary report and
  the employee profile so the two never disagree. If you touch leave math, keep
  them sharing this function.
- Attendance report ("Total L + A" column) = all-time leaves + all-time absences
  (absences not already covered by a leave).

---

## 7. Local development

**Backend** (needs Elixir + Postgres):
```bash
cd backend
mix deps.get
mix ecto.setup        # create + migrate + seed
mix phx.server        # API on :4000 (dev)
```

**Frontend**:
```bash
cd frontend
npm install
npm run dev           # Next.js on :3000, talks to NEXT_PUBLIC_API_BASE
```

**Mobile**: `cd mobile && flutter pub get && flutter run`.

Secrets (`.env`, Firebase service-account JSON, keystores) are **gitignored** —
get them from the team's secure store, never commit them.

---

## 8. Deployment (important: how prod actually works)

Production runs on a **DigitalOcean droplet** under `/opt/payroll`
(`backend` on port **4200**, `frontend` on **4300**, fronted by nginx at
payroll.amigo.gg).

⚠️ **Deploys are scp-based, not git-based.** Code is shipped straight to the
droplet (backend: `mix release --overwrite` + `systemctl restart payroll-backend`;
frontend: `deploy-frontend.sh` does an atomic `.next` swap). The droplet's
`/opt/payroll` has **no `.git`** and is the **source of truth** — it runs ahead
of this repo. So **"sync to GitHub" is a real step**, not just a push: pull the
droplet's source down, commit, then push. Don't assume `git` reflects what's live.

Build gotchas:
- Frontend: run `rm -rf .next` before a rebuild on a dirty tree — Turbopack over a
  stale `.next` can leave broken client-reference manifests (page loads OK at build
  time, crashes at runtime).
- Redesigned pages call `useDialog()` — a `<DialogProvider>` **must** be mounted in
  the root `app/layout.tsx`, or those pages crash.

---

## 9. Recent major work (2026)

- **Leave-count correctness:** de-dup overlapping leaves + half-day handling;
  unified the report and employee-page calculations behind one shared function.
- **Attendance editing:** in-app **Preview** (native React table, `report.json`)
  with per-employee inline edit-time / mark / clear + PDF download; employee-detail
  time editing; roll-call "clear mark" reset-to-normal.
- **"Total L + A"** all-time leave + absent report column.
- **Selfies → DigitalOcean Spaces** (off local disk).
- **ATS deepening:** restored dashboard, institutes directory, WhatsApp templates,
  company + team pages, public no-auth apply with AI autofill.
- **UI redesign:** flat, compact, Lucide-icon design across payroll + ATS pages.

---

*Internal project for The Salad House. Questions → Himanshu.*
