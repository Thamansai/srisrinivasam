# Sri Srinivasam Enterprises — Beverage Distribution Management

Operational godown inventory, purchases, sales, promotional schemes, expenses, and AI Excel import management for beverage distributors, powered by **React + Vite**, **Express**, and **Supabase (PostgreSQL + Authentication + Row Level Security)**.

---

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4
  - `src/lib/supabase.ts` — Centralized Supabase client with environment validation (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`)
  - `src/services/auth.service.ts` & `src/hooks/useAuth.ts` — Invitation-only Supabase Auth session, profile, and password recovery management
  - `src/services/database.service.ts` — Typed PostgreSQL CRUD & transactional RPC service
  - `src/components/AuthGate.tsx` — Sign-In, Password Reset, and Recovery gate
- **Backend (`server.ts`, `server/`)**: Express + Vite middleware
  - `server/lib/supabaseServer.ts` — Verifies caller Supabase JWT (`Authorization: Bearer <token>`) and runs server-side queries under the user's RLS context (no service role key exposed)
  - `server/routes/api.ts` & `server/services/excelAgent.ts` — Protected Excel workbook analysis (Gemini), validation, batch commit, and `.xlsx`/`.csv` report export
- **Database (`supabase/migrations/`)**:
  - `0001_initial_schema.sql` — 19 PostgreSQL tables, UUID primary keys, `created_by` ownership, triggers, indexes, and strict RLS policies
  - `0002_ledger_rpcs.sql` — ACID `SECURITY INVOKER` PL/pgSQL functions for stock movements, purchases, sales, returns, schemes, batch reversals, and starter dataset seeding

---

## Environment Variables

Configure the following variables in your environment (`.env` locally or **Settings > Secrets** in AI Studio). Never hardcode keys in source code or expose a Supabase `service_role` key.

```env
# Supabase Project URL or Project Reference ID
VITE_SUPABASE_URL="https://your-project-ref.supabase.co"
# Supabase Publishable / Anon Key
VITE_SUPABASE_ANON_KEY="your-publishable-or-anon-key"

# Server-side Supabase fallback (optional if VITE_* vars are set)
SUPABASE_URL="https://your-project-ref.supabase.co"
SUPABASE_ANON_KEY="your-publishable-or-anon-key"

# Gemini API Key for AI Excel workbook classification
GEMINI_API_KEY="your-gemini-api-key"

# Public application URL
APP_URL="http://localhost:3000"
```

---

## Supabase Database & Auth Setup

1. **Run SQL Migrations** in your Supabase Dashboard **SQL Editor** (`https://supabase.com/dashboard/project/cbvnivwxjtgagioqfhxc/sql/new`):
   - Option A (Single Paste): Paste and run `supabase/ALL_IN_ONE_SETUP.sql`
   - Option B (Step-by-step):
     1. Paste and run `supabase/migrations/0001_initial_schema.sql`
     2. Paste and run `supabase/migrations/0002_ledger_rpcs.sql`

2. **Configure Invitation-Only Authentication** in Supabase Dashboard **Authentication > Providers / Sign In**:
   - Disable **Allow new users to sign up** so public self-registration is blocked.
   - Configure **Site URL** and **Redirect URLs** to match your `APP_URL` for password reset links.
   - Create/invite authorized users from **Authentication > Users > Invite user**.
   - The `on_auth_user_created` database trigger automatically assigns `admin` to the first provisioned user and `operator` to subsequent invited users.

3. **Verify & Seed Starter Data**:
   - Sign in with an invited account.
   - Use **Load Starter Dataset** on the Dashboard or **Settings > Workspace Bootstrap** to populate sample beverage SKUs, customers, purchases, sales, and schemes if desired.

---

## Local Development & Verification

```bash
npm install
npm run lint     # TypeScript check (tsc --noEmit)
npm run build    # Production Vite bundle
npm run dev      # Express + Vite server on port 3000
```
