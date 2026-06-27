# The Salad House — Payroll + ATS · Developer Onboarding

Welcome! This is the HR/Payroll + ATS (recruiting) system for **The Salad House**.
One Phoenix backend + one Next.js frontend, sharing a DigitalOcean-managed
Postgres. Live at **payroll.amigo.gg** (plus an Android app).

> See also `README.md` for general dev notes. This file focuses on **access,
> deploy, architecture, and gotchas** — the things that aren't obvious from the code.

---

## 1. Repos & access

- **GitHub:** `github.com/tryamigo/payroll` — you've been added as **admin**.
  - Branches: **`dev`** (active development) and **`main`**. Both currently in sync.
  - ⚠️ **Production is the source of truth, not git** — see §4. The repo is a
    mirror that gets synced periodically, so always confirm against prod.
- **Server (droplet):** `root@168.144.94.51`, **SSH-key only** (password login is
  disabled).
  - The **`payroll_deploy` private key** is handed to you **separately** by
    Himanshu (secure channel) — it is **never** committed or pasted anywhere.
  - Save it, then: `chmod 600 payroll_deploy` (Mac/Linux), and connect with:
    ```
    ssh -i payroll_deploy root@168.144.94.51
    ```
- **Secrets** (DB URL, API keys, etc.) live only in env files on the droplet
  (`/opt/payroll/backend.env`, etc.) — **never** in the repo. Ask Himanshu for
  anything you need locally.

---

## 2. Stack

| Layer | Tech |
|---|---|
| Backend | Elixir / **Phoenix 1.8**, Ecto |
| Frontend | **Next.js 16** (App Router, Turbopack), Tailwind |
| DB | DigitalOcean **managed PostgreSQL** (shared by payroll + ATS) |
| Auth | Payroll: own JWT. ATS: **Guardian** (`ats_token`), SSO-handoff between them |
| Storage | DO **Spaces** (employee selfies, uploads) |
| Notifications | Twilio (SMS / WhatsApp), in-app, push |

**Two domains in one codebase:**
- `Payroll.*` / `PayrollWeb.*` — HR, attendance, payroll, leave, reimbursements.
- `Thn.*` / `ThnWeb.*` — the **ATS** (recruiting): jobs, applicants, pipeline,
  interviews, institutes, etc. Tables are prefixed `thn_*`. Mounted under
  `/api/ats` (forwarded to `ThnWeb.Router`).
- They share `Payroll.Repo`.

---

## 3. Local setup

```bash
git clone https://github.com/tryamigo/payroll.git
cd payroll

# Backend (Elixir/Phoenix) — dev API on http://localhost:4100
cd backend
mix deps.get
# create backend/.env / config with a DATABASE_URL (ask Himanshu) then:
iex -S mix phx.server

# Frontend (Next.js) — http://localhost:3000
cd ../frontend
npm install
npm run dev   # set NEXT_PUBLIC_API_BASE=http://localhost:4100/api/v1
```

Frontend route groups:
- `frontend/src/app/(app)/*` — the payroll app (admin attendance, employees,
  pay-runs, leave, reimbursements, kiosk, …).
- `frontend/src/app/ats/employer/*` — the ATS employer panel.
- `frontend/src/app/ats/jobs/*` — public candidate-facing job pages.

---

## 4. Deploy ⚠️ (scp, NOT git pull)

**`/opt/payroll` on the droplet has no `.git`.** Code is edited/built on-box and
**runs ahead of the repo**. So:

- **To deploy:** edit on the droplet (or scp files up), then rebuild + restart.
  - **Backend:**
    ```bash
    export PATH=/usr/local/elixir/bin:$PATH
    cd /opt/payroll/backend && MIX_ENV=prod mix release --overwrite && systemctl restart payroll-backend
    # health: curl 127.0.0.1:4200/api/v1/health   (give it ~8s to boot)
    ```
  - **Frontend:**
    ```bash
    /opt/payroll/deploy-frontend.sh /opt/payroll/frontend payroll-frontend
    # atomic .next swap, restarts payroll-frontend (port 4300)
    ```
- **To update GitHub** (periodic mirror): tar the droplet *source*
  (`backend/lib backend/priv/repo backend/mix.* frontend/src frontend/package*`),
  scp down, extract over the local repo, `git add -A`, commit, push `dev`.
- **Ports:** backend **4200**, frontend **4300** (nginx fronts them at
  payroll.amigo.gg).

### Migrations — the connection-cap gotcha
The managed Postgres has a low connection cap, so `mix ecto.migrate` fails with
`too_many_connections` while the app is running. Instead:
- Run the DDL via the **running app's pool**:
  `payroll rpc 'Payroll.Repo.query!("ALTER TABLE …")'`, **or** via `psql`,
- then record the version: `INSERT INTO schema_migrations (version, inserted_at) …`.
- Keep a matching migration file in `backend/priv/repo/migrations/` for history.

---

## 5. Scheduled jobs (systemd timers, not in-app)

`systemctl list-timers | grep payroll` — notably:
- **`payroll-close-day`** — 23:59 IST end-of-day closer: auto-marks **Absent**
  any active non-owner/non-kiosk employee with no check-in and no leave that day.
- `payroll-birthday-greeting`, `payroll-late-alert` (30 min), attendance
  snapshots, leave reminders, auto-checkout.

---

## 6. Key conventions

- **Mobile-responsive always** — Indian SMB users are on phones; UI must wrap, not
  side-scroll.
- **ASCII-only DB seeds** — Postgrex rejects some Latin-1 chars; strip accents
  (₹ and em/en-dashes are fine).
- **Prod-only deploys** unless told otherwise (staging exists but isn't the default).
- Attendance "worked" math, leave de-dup, and the double-shift marker all live in
  `dashboard.ex` / `attendance.ex` — keep them sharing the same helpers so the
  tile and the report can't diverge.

---

## 7. Recent feature areas (orientation)

- **Attendance:** check-in/out (+ kiosk shared-phone flow), EOD auto-absent,
  de-duplicated leave counting, **double-shift marker** (`attendance_logs.double_shift`
  + a `2x` toggle in the admin attendance preview), in-app preview with per-day CRUD,
  CSV/PDF export.
- **Leave / reimbursement self-service:** admin can adjust leave balances, edit
  pay-runs, force-approve reimbursements.
- **ATS:** jobs + pipeline + applicants + interviews + talent pool + institutes;
  **Career & Salary Guide** (editable culinary salary ladder); **Import JD**
  (upload a JD PDF/DOCX → AI autofills the New Job form, with a WYSIWYG editor for
  description/requirements).

---

## 8. First-day checklist

1. Accept the GitHub invite (admin on `tryamigo/payroll`); clone it.
2. Save the `payroll_deploy` key (from Himanshu), `chmod 600`, and confirm
   `ssh -i payroll_deploy root@168.144.94.51` works.
3. Get local env values (DB URL, etc.) from Himanshu; run backend + frontend.
4. Read §4 (deploy) **before** changing anything on prod — it's the source of truth.
5. When in doubt about live data/behaviour, check the droplet, not just the repo.

_Questions → Himanshu._
