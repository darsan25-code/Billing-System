# Phase 2 Local Development Database & Test Setup (Isolated Dev Only)

This guide sets up an **isolated local Supabase development stack** on Windows for running Phase 2 SQL migrations and the Security Acceptance Test Suite. **Do not connect to any production Supabase project or import real shop data.**

## 1. Prerequisites

Install these three tools on Windows:
1. **Docker Desktop** (required by Supabase CLI for local Postgres, Auth, PostgREST, Realtime, Storage):
   - `winget install Docker.DockerDesktop` (then launch Docker Desktop and wait until the engine is running).
2. **Supabase CLI**:
   - `winget install Supabase.CLI` (or `scoop install supabase`).
3. **PostgreSQL CLI (`psql`)** (optional if running `supabase/tests/security_acceptance.sql` directly; also available inside the Supabase Postgres container via `docker exec`):
   - `winget install PostgreSQL.PostgreSQL` (client tools only).

## 2. Start Isolated Local Supabase Dev Stack

```powershell
cd "d:\Projects\Billing System"

# Start local containers and automatically apply supabase/migrations/*.sql
supabase start

# Print local dev URL, anon key, service_role key, and DB URL
supabase status
```

Copy `.env.dev.example` to `.env.dev` (git-ignored) and paste the local keys printed by `supabase status`.

## 3. Run Phase 2 Security Acceptance Tests

### A. SQL Transaction Verification (`FORCE RLS`, `BYPASSRLS`, Ownership, Concurrency Rollback)
```powershell
# Using local psql:
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/security_acceptance.sql

# Or via Docker without installing psql on host:
Get-Content supabase/tests/security_acceptance.sql -Raw | docker exec -i supabase_db_svmh-billing-dev psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

### B. HTTP / PostgREST / Auth / Concurrency / Storage E2E Tests
```powershell
# Run existing v1.0 regression suite (must remain 16/16 PASS)
node tests/run-tests.js

# Run Phase 2 Cloud Security & Concurrency acceptance suite against local Supabase
node tests/security-acceptance.mjs
```

### C. Reset Local Dev Database Cleanly
```powershell
supabase db reset
```
