# Payroll Backend (AmigoPay)

Phoenix 1.8 / Elixir 1.19 API service for the Razorpay-Payroll-style clone.
Backed by **DigitalOcean Managed PostgreSQL**.

## First-time setup

### 1. Rotate the DO database password
The original password was exposed in chat. Reset it:
- DO Dashboard → Databases → your cluster → **Users & Databases** → `doadmin` → Reset password.

### 2. Create the `payroll` database inside the cluster
The cluster ships with `defaultdb`. Create a dedicated DB:

```bash
psql "postgresql://doadmin:<NEW_PASSWORD>@himanshu-cluster-do-user-8094382-0.m.db.ondigitalocean.com:25060/defaultdb?sslmode=require" \
  -c "CREATE DATABASE payroll;"
```

(Or use the DO dashboard → cluster → Users & Databases → "Add Database".)

### 3. Configure local `.env`
```bash
cp .env.example .env
# Edit .env, paste the new password
```

### 4. Run migrations
```bash
# Load .env into the shell
set -a; source .env; set +a

mix deps.get
mix ecto.migrate
mix phx.server
```

### 5. Verify
```bash
curl http://localhost:4100/api/v1/health
# => {"status":"ok","database":"ok",...}
```

## Modules (contexts)

- `Payroll.Accounts` — companies, users, memberships (multi-tenant)
- `Payroll.HR` — employees, departments, designations
- `Payroll.Payroll` — salary structures, pay components, pay runs, payslips
- `Payroll.Attendance` — leave types, balances, requests, holidays
- `Payroll.Tax` — IT declarations, declaration items
- `Payroll.Reimbursements` — claims
- `Payroll.Documents` — document storage references

## What's NOT done yet

- Authentication (login/JWT)
- Multi-tenant query scoping helpers
- Payroll calculator (Indian tax slabs, HRA, 80C, etc.)
- Payslip PDF generation
- File upload storage
- Frontend (Next.js) routes
