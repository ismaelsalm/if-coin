# [PROJECT_NAME] Constitution

## Core Principles

### I. Financial Accuracy & Mathematical Integrity (NON-NEGOTIABLE)
- Money is never stored as floating-point numbers. All monetary values must use integer cents (or minor units) or high-precision decimal types (e.g. `DECIMAL(14, 2)` or `BIGINT` in cents) to avoid IEEE 754 rounding errors.
- Every transaction follows double-entry principles or clear balance audit trails: debits equal credits, and every account balance is verifiable from transaction history.

### II. Zero Data Loss & Auditability
- Financial records must never be hard-deleted without an explicit audit log. Soft-deletes and immutable transaction logs are prioritized.
- Automated local backups (and exportable database snapshots) are mandatory before any schema migration.

### III. Portability & Cloud-Ready Architecture
- The system must adhere to 12-Factor App principles. Configuration lives in environment variables.
- The system must run identically in a local Docker Compose setup (home server) and a Google Cloud environment (Cloud Run + Cloud SQL).
- Decouple compute from storage: no local ephemeral disk dependencies for persistent state.

### IV. Type Safety & Contract-First Design
- Strict TypeScript everywhere (frontend and backend).
- API request/response schemas are validated at runtime (e.g., Zod / TypeBox) to prevent corrupted inputs from reaching business logic.

### V. Privacy & Self-Hosted Sovereignty
- Financial data is personal, sensitive, and private.
- No telemetry, no third-party tracking, and all secret keys/passwords must be salted, hashed, and isolated.

---

## Technical Governance & Standards

- **Frontend:** Vue 3 (Composition API) + TypeScript + Vite + Tailwind CSS / UI library.
- **Backend:** Node.js + TypeScript (modular, clean architecture, RESTful / typed endpoints).
- **Database:** PostgreSQL (relational integrity, transactions, ACID compliance, easy migration to Cloud SQL).
- **Containerization:** Multi-stage Dockerfiles + Docker Compose for seamless single-command local running and GCP Cloud Run deployability.

## Quality Gates & Verification
1. Specs must be written and approved before implementation begins.
2. Every core financial calculation must have unit tests with boundary and edge cases (zero, negative, fractions, currency conversions).
3. Database migrations must be forward-only and repeatable.
