# if-coin Constitution

## Core Principles

### I. Financial Accuracy & Mathematical Integrity (NON-NEGOTIABLE)
- Money is never stored as floating-point numbers. All monetary values must use integer cents (minor units, e.g. `BIGINT` in cents) or high-precision decimal representations (`DECIMAL(14, 2)`) to eliminate IEEE 754 rounding drift.
- Every transaction follows clear balance audit trails and ledger integrity: debits equal credits, and every account balance is mathematically verifiable from history.

### II. Extreme Efficiency, Reuse & Human Maintainability
- **Reuse Over Reinvent:** Always favor battle-tested libraries and native platform features over custom, brittle micro-frameworks.
- **Human-First Simplicity:** Code must be clean, readable, modular, and maintainable by a human developer without needing an AI agent just to decipher it.
- **Resource Frugality:** The system must run effortlessly on modest home-server hardware with minimal CPU, RAM, and token footprint.

### III. Performance Strategy & Rust Sideways Extensibility
- Build cleanly in TypeScript first for developer velocity and rapid iteration.
- Computationally heavy modules (e.g. bulk statement parsing, massive batch reconciliations) must be architected with clear boundary interfaces.
- When benchmarks justify it, intensive tasks will be pinned for a sidecar or native rewrite in **Rust** (via N-API or standalone micro-service).

### IV. Security, Ethical Boundaries & Defensive Integrity
- **Strict Non-Aggression:** The system, its tools, scripts, and any automated agents working on it must never engage in unauthorized cyber attacks, penetration attempts, or destructive operations against any targets, strictly protecting Brazilian public services, government infrastructure, and general network integrity.
- **Defense in Depth:** Personal financial data is sovereign. Passwords must be hashed (Argon2/bcrypt), sessions securely signed, and SQL queries strictly parameterized.

### V. Currency Agnostic & Localization Ready
- The system core is currency-agnostic: every monetary amount is bound to an ISO 4217 currency code (default: `BRL` - R$).
- UI strings, date/time, and number formats must support internationalization (i18n) from the foundation.

### VI. Context Partitioning (Personal, Shared House, Business)
- Multi-user and multi-workspace aware: clearly isolate Personal finances, Shared Living / Split Bills, and Joint Business Ventures to avoid balance contamination.

### VII. Portability & Cloud-Readiness
- Adheres to 12-Factor App principles. Configuration via environment variables.
- Runs identically in a local Docker Compose setup (home server) and Google Cloud (Cloud Run + Cloud SQL).
- Persistent state lives only in PostgreSQL and designated object storage.

---

## Technical Governance & Standards

- **Frontend:** Vue 3 (Composition API) + TypeScript + Vite + Tailwind CSS / UI library + Pinia.
- **Backend:** Node.js + TypeScript (modular, schema-validated with Zod/TypeBox).
- **Database:** PostgreSQL (ACID compliance, relational constraints, ready for Cloud SQL).
- **High-Performance Extensions:** Rust (earmarked for CPU/batch-heavy tasks).
- **Packaging:** Multi-stage Dockerfiles + Docker Compose.

## Quality Gates & Verification
1. Specs must be written and approved before implementation begins.
2. Every core financial calculation and split algorithm must have automated tests with edge cases (odd splits, zero balances, negative values).
3. Database migrations must be forward-only and repeatable.
