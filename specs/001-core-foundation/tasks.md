# Implementation Tasks: Milestone 1 - Core Foundation & UI Shell

**Spec Reference:** [`specs/001-core-foundation/spec.md`](file:///c:/Projetos/me-accountant/specs/001-core-foundation/spec.md)  
**Plan Reference:** [`specs/001-core-foundation/plan.md`](file:///c:/Projetos/me-accountant/specs/001-core-foundation/plan.md)  

---

## Phase 1: Environment & Project Scaffolding
- [x] **Task 1.1:** Initialize monorepo root (`package.json`, pnpm/npm workspace configuration, `.env.example`, `.dockerignore`).
- [x] **Task 1.2:** Configure `docker-compose.yml` with PostgreSQL 16 service, volume persistence, and healthchecks.
- [x] **Task 1.3:** Scaffold `packages/backend` with TypeScript, Fastify, and build scripts.
- [x] **Task 1.4:** Scaffold `packages/frontend` with Vite, Vue 3, TypeScript, Tailwind CSS, and `shadcn-vue` baseline.

## Phase 2: Database Layer & Domain Models
- [x] **Task 2.1:** Setup Drizzle ORM + `pg` in `packages/backend` with the approved schema (`users`, `workspaces`, `workspace_members`, `accounts`, `account_delegations`, `envelopes`).
- [x] **Task 2.2:** Create seed script (`src/db/seed.ts`) generating default user ("Admin"), default workspaces ("Minhas Finanças", "Apartamento", "Venture"), and sample accounts.
- [ ] **Task 2.3:** Generate and run initial SQL migration and verify database tables in PostgreSQL. *(SQL generated; awaiting live PostgreSQL/Docker server)*

## Phase 3: Backend API & Service Layer
- [x] **Task 3.1:** Implement Workspace service and endpoints (`GET /workspaces`, `POST /workspaces`).
- [x] **Task 3.2:** Implement Account service and endpoints (`GET /accounts`, `POST /accounts`, `PUT /accounts/:id`, `DELETE /accounts/:id`) supporting `BIGINT` minor units.
- [x] **Task 3.3:** Implement Account Delegation (`POST /accounts/:id/delegate`) and Balance Reconciliation Diff Check (`POST /accounts/:id/reconcile-check`).
- [x] **Task 3.4:** Implement Envelope service and endpoints (`GET /envelopes`, `POST /envelopes`, `PUT /envelopes/:id`).
- [x] **Task 3.5:** Write automated integration tests for account balance integrity and delegation filtering.

## Phase 4: Frontend UI Shell & State Management
- [x] **Task 4.1:** Ingest Google Stitch export (`design/design.md` + `design/screens/*.html`) into Tailwind CSS tokens and install only required `shadcn-vue` primitives.
- [x] **Task 4.2:** Create Pinia `useFinanceStore` with persistent active workspace state.
- [x] **Task 4.3:** Build application layout: responsive sidebar, top-bar header with `WorkspaceSwitcher`, and currency/theme toggle.
- [x] **Task 4.4:** Build `AccountsView`: Summary cards (Net Worth, Checking, Credit, Investment), account list, "New Account" dialog, and "Check Real Balance / Diff" widget.
- [x] **Task 4.5:** Build `EnvelopesView`: Virtual envelopes list, progress towards targets, and allocation editor.
- [x] **Task 4.6:** Wire cross-workspace delegation badge (indicating whether an account is native or shared from another workspace).

## Phase 5: Verification & Quality Gates
- [ ] **Task 5.1:** Run full end-to-end boot via Docker (`docker compose up -d`).
- [ ] **Task 5.2:** Verify user journeys (create account, switch workspace, delegate account, view filtered balances).
- [x] **Task 5.3:** Validate zero TypeScript errors across both backend and frontend packages.
