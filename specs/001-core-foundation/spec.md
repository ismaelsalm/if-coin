# Feature Specification: Milestone 1 - Core Foundation & UI Shell

**Branch:** `specs/001-core-foundation`  
**Status:** `READY FOR REVIEW`  
**Priority:** `P0 - Blocker (Bedrock)`  

---

## 1. Executive Summary & Problem Statement
To build a self-hosted, sovereign personal accountant system, we must first establish a stable foundation:
- A responsive, high-performance UI shell with **shadcn-vue**.
- A multi-workspace model that strictly partitions **Personal**, **Shared Living (Apartment)**, and **Business Venture** finances.
- An account hierarchy supporting physical liquidity (Checking, Credit Card, Cash, Investment) alongside virtual allocations (**Envelopes**).
- Cross-workspace account delegation (Option A) to expose specific accounts/boxes to shared spaces without leaking personal net worth.

---

## 2. User Scenarios & Personas

### Primary Persona
* **Name:** Sovereign Finance Manager (Owner)
* **Goal:** Have a clean, unified dashboard to manage multiple bank accounts and allocate money into virtual envelopes across distinct life contexts (Personal, Apartment, Business).

### User Stories & Acceptance Criteria

- **US-1: Workspace Switching & Context Isolation**
  - *As a* user,
  - *I want to* switch between my Personal, Apartment, and Business workspaces from a top-bar dropdown,
  - *So that* I never see personal balances when reviewing shared expenses, and vice versa.
  - **Acceptance Criteria:**
    - [ ] Switching workspace changes active context immediately without a full page reload.
    - [ ] Navigating to accounts or dashboard queries only data belonging to or delegated into the active workspace.

- **US-2: Physical Account Management**
  - *As a* user,
  - *I want to* create and edit accounts (Checking, Credit Card, Cash, Investment) with an institution tag (e.g., Nubank, Inter, XP) and opening balance,
  - *So that* the system accurately reflects where my money legally resides.
  - **Acceptance Criteria:**
    - [ ] Account form validates name, institution, account type, currency (default BRL), and initial balance.
    - [ ] Credit card accounts require Credit Limit, Statement Closing Day (e.g. 25), and Due Day (e.g. 5).
    - [ ] Balances are stored as integer cents (`BIGINT`) with zero rounding error.

- **US-3: Virtual Envelopes (Caixinhas)**
  - *As a* user,
  - *I want to* create virtual envelopes inside an account (e.g., "Emergency Fund", "Vacation", "Car Savings"),
  - *So that* I can allocate portions of my bank balance to specific goals without opening separate bank accounts.
  - **Acceptance Criteria:**
    - [ ] Envelopes can have an allocated target and current assigned balance.
    - [ ] Sum of envelope balances cannot exceed the parent account's liquid balance unless explicitly allowed as unallocated.

- **US-4: Cross-Workspace Account Delegation (Option A)**
  - *As a* user,
  - *I want to* mark a specific account or envelope in my Personal workspace as "Delegated to Apartment Workspace",
  - *So that* members of the Apartment workspace can view that balance and record shared transactions against it without seeing my other accounts.
  - **Acceptance Criteria:**
    - [ ] Account settings view contains a "Share with Workspace" multi-select.
    - [ ] Delegated accounts appear in the shared workspace labeled with the owner's tag (e.g., "Nubank Apt Box (Ismael)").

- **US-5: Account Balance Reconciliation (Expected vs. Actual Diff Check)**
  - *As a* user,
  - *I want to* enter the real current balance shown in my bank app for any account and immediately see the difference against the ledger balance,
  - *So that* I can spot missing or mistyped transactions and either hunt them down or create an explicit adjustment entry.
  - **Acceptance Criteria:**
    - [ ] Each account supports entering an "Actual Bank Balance" checkpoint.
    - [ ] System computes and displays `Diff = Actual - Expected` clearly (e.g., `- R$ 79,50` missing expense or `+ R$ 150,00` unrecorded inflow).
    - [ ] User can keep the unreconciled diff badge pinned while hunting missing entries, or trigger a one-click `RECONCILIATION_ADJUSTMENT` transaction with full audit trail.

---

## 3. Functional Requirements (FR)

- **[FR-001]:** The system must provide a global navigation sidebar with links to Dashboard, Accounts, Envelopes, Transactions (placeholder for M2), and Settings.
- **[FR-002]:** A workspace switcher component must be persistently visible in the UI header.
- **[FR-003]:** Account CRUD: Users can Create, Read, Update, and Archive accounts.
- **[FR-004]:** The dashboard must display total net worth, liquid cash, credit card debt, and invested assets for the active workspace.
- **[FR-005]:** Initial account creation must record an immutable initial ledger balance transaction (`OPENING_BALANCE`).
- **[FR-006]:** All monetary figures must be formatted with the workspace's default currency (e.g., `pt-BR` / `BRL`: `R$ 1.500,00`).
- **[FR-007]:** Each account must expose a reconciliation check storing the latest `reconciledBalance` and `reconciledAt` timestamp, calculating live `diff = actual - expected` without silently mutating ledger balances.

---

## 4. Non-Functional Requirements (NFR)

- **Performance:** Dashboard and accounts list must load in < 150ms on a local server.
- **Frugality:** Docker container footprint must remain lightweight (< 250MB RAM for the full stack).
- **Mathematical Integrity:** All monetary values stored and computed in minor units (integer cents).
- **Design System:** All components sourced from `shadcn-vue` with dark/light mode toggle.
- **Portability:** Everything runs via `docker compose up -d` with zero external cloud dependencies.

---

## 5. Edge Cases & Error Handling

- **Negative Initial Balance:** Allowed for Credit Cards (representing current debt) or overdrafts, rejected for Cash/Savings.
- **Deleting an Account with History:** Accounts with transactions cannot be hard-deleted; they can only be `Archived`.
- **Cycle Date Inconsistencies:** Credit card closing/due days must handle short months (e.g., February 28/29). If closing date is 31, it clamps to the last day of the month.
- **Unauthorized Cross-Workspace Access:** Backend API must verify workspace membership on every request.

---

## 6. Success Criteria (SC)

- **[SC-001]:** User can boot the project with `docker compose up -d` and view the web interface at `http://localhost:3000`.
- **[SC-002]:** User can create 3 workspaces (Personal, Apartment, Venture) and create 4 accounts (Nubank Checking, Nubank Card, XP Investment, Cash Wallet).
- **[SC-003]:** User can delegate the "Apartment" account from Personal to the Apartment workspace and verify it appears in both contexts.
- **[SC-004]:** Zero TypeScript errors and all database schema migrations run cleanly.

---

## 7. Open Questions & Assumptions
- **Assumption:** For local single-machine operation, an auto-authenticated default user (`Admin`) is created on first boot to allow frictionless local development without mandatory login screens.
