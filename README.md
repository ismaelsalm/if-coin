# if-coin

Self-hosted, sovereign personal and shared accounting system built with **Spec-Driven Development** (GitHub Spec Kit).

Designed to stay lean, human-maintainable, currency-agnostic (default `BRL`), and portable between a local Docker home server and future cloud hosting.

> **New here / starting with a clean database?** Follow the step-by-step
> [**if-coin Getting Started Tutorial**](docs/TUTORIAL.md) — it covers workspaces,
> accounts, your first transactions, imports, reconciliation, budgets, recurring bills,
> envelopes, the projection simulator, backups and how to reset the database.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Vue 3 (Composition API), TypeScript, Vite, Pinia, Vue Router, Tailwind CSS, `lucide-vue-next` |
| **Backend** | Node.js 22, TypeScript, Fastify, Zod, Drizzle ORM |
| **Database** | PostgreSQL 16 (integer cents `BIGINT` — zero floating-point math) |
| **Design Tokens** | Google Stitch export ([`design/design.md`](design/design.md) & [`design/screens/`](design/screens/)) |
| **Containers** | Docker & Docker Compose (with Nginx static frontend + API proxy) |

---

## Current Status & Roadmap

- **Part 1 — Core Foundation & UI Shell** *(Implemented)* — [`specs/001-core-foundation/`](specs/001-core-foundation/)
  - Multi-workspace partitioning (`Minhas Finanças`, `Apartamento`, `Venture`, plus custom workspaces)
  - Physical account management (Checking, Caixinha/Savings, Credit Cards with closing/due days & limits, Investments, Cash) and soft-archiving
  - Cross-workspace account delegation (**Option A**: expose specific accounts/boxes to shared workspaces)
  - Balance Reconciliation Diff Check (`Conferir Saldo`: Hunt Mode flag vs. 1-click `RECONCILIATION_ADJUSTMENT` entry)
  - Virtual Envelopes linked to real accounts
  - Immutable ledger audit entries (`OPENING_BALANCE`, `RECONCILIATION_ADJUSTMENT`)
- **Part 2 — Fast Ledger, Installments, Category Memory & Importer** *(Implemented)* — [`specs/002-ledger-and-importer/`](specs/002-ledger-and-importer/)
  - Keyboard-first spreadsheet ledger, `⌘K` CLI parser (`100x3 Cooper @cartao #supermercado`), grouped installments, local rule + Naive Bayes category predictor, and statement importer (Nubank OFX/XLSX/PDF, Mercado Pago PDF, Sicredi PDF)
- **Part 3 — Planning & Projection** *(Implemented)* — [`specs/003-budgets-and-projection/`](specs/003-budgets-and-projection/)
  - Workspace-scoped monthly budgets, recurring bills, and interactive Runway Simulator (*Months Until Red*)
- **Part 4 — Assets & Goals** *(Planned)*
  - Inventory catalog linked to installments, receipt/warranty path & URL vault, and goal velocity tracking
- **Part 5 — Collaboration & Performance** *(Planned)*
  - Multi-user authentication, shared bill-split settle-up matrix, business venture P&L, and optional Rust sidecar for CPU-heavy tasks

---

## Quick Start

Install workspace dependencies once at the repository root:

```bash
npm install
```

### Option A: Instant Local Preview (In-Memory, No Docker/PostgreSQL Required)

Runs the Fastify backend seeded with demo workspaces/accounts in memory (`:3001`) and the Vue 3 Vite server (`:3000`):

```bash
# Terminal 1 — Backend API (in-memory mode)
npm --workspace=@ifcoin/backend run dev -- --memory

# Terminal 2 — Frontend UI
npm run dev:frontend
```

Open **`http://localhost:3000`** in your browser. *(Port `3001` is the JSON API only; health check at `http://localhost:3001/api/v1/health`.)*

---

### Option B: Full Docker Stack (PostgreSQL + Backend + Frontend)

Copy `.env.example` to `.env` if you want to customize credentials, then boot all services:

```bash
docker compose up -d --build
docker compose exec backend npm run db:migrate:prod
# Optional: load demo workspaces/accounts/rules (skip for a clean real-data start)
docker compose exec backend npm run db:seed:prod
```

Open **`http://localhost:3000`**.

The `:prod` scripts run the compiled JavaScript inside the container, so they do not need
TypeScript source files, `tsx`, or Drizzle Kit in the production image. Both commands are safe
to rerun. If the backend image was built before these scripts existed, rebuild it with
`docker compose up -d --build backend` first.

The database starts empty once migrations are applied. Create your first workspace in
**Configurações** — see the [tutorial](docs/TUTORIAL.md) for the complete walkthrough and
for `db:clean:prod` (wipe all data and start over).

---

## Verification & Scripts

```bash
npm run typecheck   # TypeScript checks across backend and frontend (vue-tsc)
npm run build       # Compile backend and build Vite production bundle
npm run test        # Run backend domain unit tests & Fastify API integration tests
```

Database helpers (`packages/backend`):

```bash
npm --workspace=@ifcoin/backend run db:generate   # Generate Drizzle SQL migrations
npm --workspace=@ifcoin/backend run db:migrate    # Apply migrations to DATABASE_URL
npm --workspace=@ifcoin/backend run db:seed       # Seed default user, workspaces, and accounts
npm --workspace=@ifcoin/backend run db:clean      # Erase ALL data (keeps schema); start over
```

---

## Project Structure

```text
if-coin/
├── .specify/                     # GitHub Spec Kit constitution & templates
├── specs/                        # Feature specs, plans, and atomic task cards
│   ├── 001-core-foundation/
│   ├── 002-ledger-and-importer/
│   └── 003-budgets-and-projection/
├── docs/TUTORIAL.md              # Step-by-step getting-started guide
├── design/                       # Google Stitch design system & HTML screen references
├── packages/
│   ├── backend/                  # Fastify API, Drizzle ORM schema, domain math & tests
│   └── frontend/                 # Vue 3 + Pinia + Tailwind UI
├── docker-compose.yml
└── package.json
```
