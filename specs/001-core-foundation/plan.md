# Technical Implementation Plan: if-coin — Milestone 1 - Core Foundation & UI Shell

**Spec Reference:** [`specs/001-core-foundation/spec.md`](file:///c:/Projetos/me-accountant/specs/001-core-foundation/spec.md)  
**Status:** `READY FOR REVIEW`  
**Author:** `Antigravity Orchestrator`  

---

## 1. Architecture Overview & Project Layout

We will use a clean, lightweight monorepo structure with standard npm/pnpm workspaces:

```
if-coin/
├── docker-compose.yml              # Local Postgres + Backend + Frontend containers
├── design/                         # Google Stitch export (design.md + screens/*.html)
├── .env.example
├── packages/
│   ├── backend/                    # Node.js + Fastify + Drizzle ORM + TypeScript
│   │   ├── drizzle/                # SQL migrations & Drizzle schema
│   │   │   ├── schema.ts           # Database schema definition
│   │   │   └── migrations/
│   │   ├── src/
│   │   │   ├── routes/             # Typed API route handlers
│   │   │   ├── services/           # Core domain logic & balance calculations
│   │   │   ├── plugins/            # Fastify plugins (cors, prisma, auth)
│   │   │   └── server.ts           # Entry point
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── frontend/                   # Vue 3 + Vite + Tailwind CSS + shadcn-vue
│       ├── src/
│       │   ├── components/
│       │   │   ├── ui/             # shadcn-vue base components (Button, Table, Dialog, etc.)
│       │   │   ├── layout/         # Sidebar, Header, WorkspaceSwitcher
│       │   │   └── accounts/       # AccountCard, AccountModal, EnvelopeList
│       │   ├── stores/             # Pinia stores (workspaceStore, accountStore)
│       │   ├── views/              # DashboardView, AccountsView, SettingsView
│       │   ├── lib/                # API client, currency formatters, utils
│       │   ├── App.vue
│       │   └── main.ts
│       ├── package.json
│       ├── vite.config.ts
│       └── tailwind.config.js
```

---

## 2. Constitution Check

- [x] **Financial Accuracy:** All monetary amounts are stored as `BigInt` (cents/minor units) in PostgreSQL.
- [x] **Auditability:** Opening balances create real immutable ledger transactions. Soft deletes (`isArchived: true`) prevent data loss.
- [x] **Extreme Efficiency:** Fastify backend boots in < 50ms; Drizzle ORM avoids heavy binary engines; Vite frontend builds lean static bundles using Stitch HTML/Tailwind + on-demand `shadcn-vue` primitives.
- [x] **Rust Sideways Strategy:** Fastify services are wrapped in clean TypeScript service interfaces, ready to be offloaded to Rust sidecars when bulk parsing begins in M5.
- [x] **Sovereignty & Security:** Local-first, no external telemetry, strict parameterization via Drizzle ORM.
- [x] **Multi-Tenancy:** Workspaces and Cross-Workspace Account delegations are modeled at the database constraint level.

---

## 3. Technology Stack & Key Dependencies

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Runtime & Language** | Node.js v22 + TypeScript | Type safety end-to-end |
| **Backend Framework** | Fastify | High throughput, low memory, schema-validated |
| **Database & ORM** | PostgreSQL 16 + Drizzle ORM | ACID compliance, zero-bloat SQL migrations, low RAM/token footprint |
| **Frontend Framework** | Vue 3 (Composition API) | Reactive, performant UI |
| **UI Design & Components** | Google Stitch (`design/stitch/`) + `shadcn-vue` + `lucide-vue-next` | Stitch tokens/layouts + accessible UI primitives |
| **Styling** | Tailwind CSS | Fast, consistent utility design |
| **State Management** | Pinia | Global workspace and accounts state |
| **Containerization** | Docker & Docker Compose | Single-command local server execution |

---

## 4. Database Schema (Drizzle ORM / PostgreSQL DDL)

*(Implemented in `packages/backend/src/db/schema.ts` using Drizzle `pgTable` with `bigint({ mode: 'bigint' })` or `bigint({ mode: 'number' })` safe integer cents.)*

```sql
-- Core tables for Milestone 1
-- Enums: account_type ('CHECKING', 'CREDIT_CARD', 'SAVINGS', 'INVESTMENT', 'CASH')
--        workspace_role ('OWNER', 'MEMBER', 'VIEWER')

CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE workspaces (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  currency    TEXT NOT NULL DEFAULT 'BRL',
  is_shared   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE workspace_members (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'MEMBER',
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE accounts (
  id                      TEXT PRIMARY KEY,
  workspace_id            TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name                    TEXT NOT NULL,
  institution             TEXT NOT NULL,
  type                    TEXT NOT NULL,
  currency                TEXT NOT NULL DEFAULT 'BRL',
  initial_balance_cents   BIGINT NOT NULL DEFAULT 0,
  current_balance_cents   BIGINT NOT NULL DEFAULT 0,
  last_checked_cents      BIGINT,                 -- Last user-entered real bank balance
  last_checked_at         TIMESTAMPTZ,            -- Timestamp of balance checkpoint
  is_archived             BOOLEAN NOT NULL DEFAULT FALSE,
  credit_limit_cents      BIGINT,
  closing_day             INT,
  due_day                 INT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Option A: Cross-Workspace Account Delegation
CREATE TABLE account_delegations (
  id                   TEXT PRIMARY KEY,
  account_id           TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  target_workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  can_write            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, target_workspace_id)
);

CREATE TABLE envelopes (
  id                   TEXT PRIMARY KEY,
  workspace_id         TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id           TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  target_amount_cents  BIGINT,
  balance_cents        BIGINT NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 5. API Contracts & Endpoints

All endpoints validate payloads with Zod schemas and require an active `X-Workspace-Id` header.

### Workspaces
- `GET /api/v1/workspaces`: List workspaces accessible to current user.
- `POST /api/v1/workspaces`: Create new workspace (Personal, Apartment, Venture).
- `GET /api/v1/workspaces/:id`: Get workspace details and summary stats.

### Accounts
- `GET /api/v1/accounts`: List all accounts (owned + delegated into active workspace) with balances.
- `POST /api/v1/accounts`: Create an account (Checking, Card, Investment, Cash).
- `PUT /api/v1/accounts/:id`: Update account metadata or credit card cycle parameters.
- `POST /api/v1/accounts/:id/delegate`: Delegate account view/write access to another workspace (Option A).
- `POST /api/v1/accounts/:id/reconcile-check`: Submit actual bank balance (`actualCents`), store checkpoint, and return `{ expectedCents, actualCents, diffCents }` (plus optional `createAdjustment: boolean`).
- `DELETE /api/v1/accounts/:id`: Soft-archive account.

### Envelopes
- `GET /api/v1/envelopes`: List envelopes in active workspace.
- `POST /api/v1/envelopes`: Create envelope linked to an account.
- `PUT /api/v1/envelopes/:id`: Update envelope target or allocation.

---

## 6. Docker & Local Deployment

A single `docker-compose.yml`:
1. **db:** `postgres:16-alpine` with healthchecks and persistent volume `pgdata`.
2. **backend:** Node 22 Alpine, hot-reloading with Fastify and auto-running migrations.
3. **frontend:** Vite dev server (or Nginx in production container) exposed on port 3000.
