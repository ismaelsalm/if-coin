# Feature Specification: Part 2 - Fast Ledger, Installments, Category Memory & Statement Importer

**Branch:** `specs/002-ledger-and-importer`  
**Status:** `APPROVED FOR IMPLEMENTATION`  
**Priority:** `P0 - Core Daily Driver`  
**Depends On:** Part 1 (`specs/001-core-foundation`)

---

## 1. Executive Summary & Problem Statement
Part 1 established workspaces, physical accounts, virtual envelopes, and balance reconciliation. To become a daily-driver personal accountant, **if-coin** needs:
1. **Zero-friction transaction entry:** A high-density spreadsheet grid, a `⌘K` CLI bar (`100x3 Cooper @cartao #supermercado`), and an advanced modal.
2. **Installment awareness:** Purchases split across months (e.g., `10x`) must be grouped under a parent plan and mapped to credit card billing cycles.
3. **Category Memory & Smart Prediction:** Automatically suggest categories from past payee rules and a lightweight local statistical classifier trained on the user's ledger.
4. **Statement Importer (OFX / XLSX / PDF):** Bulk-import historical and monthly statements from **Nubank** (OFX, XLSX, PDF), **Mercado Pago** (PDF), and **Sicredi** (PDF) with deterministic deduplication and preview before commit.

---

## 2. User Scenarios & Acceptance Criteria

### US-1: Keyboard-First Spreadsheet Ledger
- *As a* user,
- *I want to* type transactions directly into a top inline row (`Data | Conta | Descrição | Categoria | Parcela | Valor | Status`) using `Tab` and `Enter`,
- *So that* logging 15 receipts takes under a minute and account balances update atomically.
- **Acceptance Criteria:**
  - [ ] Pressing `Enter` in the entry row validates, saves, updates account `current_balance_cents`, clears description/amount, and returns focus to `Descrição`.
  - [ ] Filtering by Month (`YYYY-MM`), Account, Category, and search text updates visible rows and footer totals (`Entradas`, `Saídas`, `Líquido`).
  - [ ] Toggling row status (`CLEARED` / `PENDING`) persists immediately.

### US-2: `⌘K` CLI Quick-Entry Bar
- *As a* user,
- *I want to* press `⌘K` (or `Ctrl+K`) anywhere in the app and type `100x3 Cooper @cartao #supermercado`,
- *So that* I can record expenses, transfers, or installments without touching the mouse.
- **Acceptance Criteria:**
  - [ ] Parser extracts: amount (or `installmentAmount x count` vs `total / count`), description, `@account` alias, `#category` tag, and optional `+income` sign.
  - [ ] Shows a live parsed preview chip row before pressing `Enter` to confirm.

### US-3: Installment Engine (*Parcelamentos*)
- *As a* user,
- *I want to* create a purchase in `N` installments (e.g., `10x` of `R$ 150,00` or total `R$ 1.500,00 / 10`),
- *So that* future monthly charges appear in my ledger (`1/10`, `2/10`, ...) aligned with credit card closing dates and can be viewed grouped.
- **Acceptance Criteria:**
  - [ ] Creates 1 `installment_plans` parent record and `N` child `ledger_entries` (`installmentIndex` `1..N`).
  - [ ] Penny remainder from non-divisible totals (e.g., `R$ 100,00 / 3`) is absorbed cleanly on the 1st installment (`3334`, `3333`, `3333` cents) so sum === total down to the cent.
  - [ ] Credit card `closing_day` determines whether `1/N` falls in the current billing month or next month.
  - [ ] Ledger supports toggling between **Flat Monthly View** and **Grouped Installment Summary**.

### US-4: Category Memory & Local ML Classifier
- *As a* user,
- *I want* the system to remember that `"COOPER"` belongs to `Alimentação` and predict categories for unfamiliar merchants based on my history,
- *So that* manual entries and imported statements require minimal manual tagging.
- **Acceptance Criteria:**
  - [ ] Normalizer strips noise (`PARC 02/10`, `PIX ENVIADO`, numbers, extra spaces) before matching.
  - [ ] Saving/editing a categorized entry reinforces `payee_rules` (`normalized_pattern -> category_id`).
  - [ ] When no exact rule matches, a local Naive Bayes classifier trained on workspace ledger entries returns `{ categoryId, confidence }` (or `null` below confidence threshold).

### US-5: Bank Statement Importer (OFX / XLSX / PDF)
- *As a* user,
- *I want to* upload statements from **Nubank** (OFX, XLSX, PDF), **Mercado Pago** (PDF), or **Sicredi** (PDF), preview parsed rows with duplicate flags and auto-suggested categories, and commit them into an account,
- *So that* I can onboard months of history and keep accounts reconciled effortlessly.
- **Acceptance Criteria:**
  - [ ] Upload accepts `.ofx`, `.xlsx`, `.csv`, and `.pdf` files (`POST /api/v1/imports/preview`).
  - [ ] Parser uses pluggable `BankStatementAdapter` modules (`ofx`, `nubank-xlsx`, `nubank-pdf`, `mercado-pago-pdf`, `sicredi-pdf`).
  - [ ] Each parsed row receives a deterministic `importHash` (and `externalId` from OFX `FITID` when present); rows already in `ledger_entries` are flagged `DUPLICATE` and unchecked by default.
  - [ ] Committing (`POST /api/v1/imports/commit`) inserts selected rows inside a single ACID database transaction, updates `account.current_balance_cents`, and learns payee rules.

### US-6: Internal Transfers
- *As a* user,
- *I want to* transfer money between two accounts (e.g., `Nubank Corrente` → `Nubank Cartão` invoice payment, or `Corrente` → `XP`),
- *So that* my net worth stays unchanged while both account balances stay accurate.
- **Acceptance Criteria:**
  - [ ] Creates two linked `TRANSFER` entries sharing a `transfer_group_id` (`-amountCents` on source, `+amountCents` on destination) inside one DB transaction.

---

## 3. Functional Requirements
- **[FR-008]:** Workspace-scoped `categories` CRUD with default Brazilian personal finance seed categories (`Alimentação`, `Moradia`, `Casa / Móveis`, `Transporte`, `Saúde`, `Lazer`, `Educação`, `Renda`, `Investimentos`, `Transferência`).
- **[FR-009]:** Every ledger mutation (`POST /ledger`, `PATCH /ledger/:id`, `DELETE /ledger/:id` soft-void, `POST /imports/commit`) must atomically recalculate or adjust `accounts.current_balance_cents` in PostgreSQL inside a transaction.
- **[FR-010]:** All monetary calculations remain integer cents (`BIGINT` / safe integers) with zero floating-point arithmetic.
- **[FR-011]:** Advanced transaction modal supports attachment references (`attachmentRef`: local server file path or URL, as defined in M1/M4 specs).

---

## 4. Non-Functional Requirements
- **Zero Python/Heavy ML Bloat:** Category classifier runs in pure TypeScript (`< 1 MB` RAM, `< 5ms` inference).
- **Adapter Isolation (Rust-Ready):** Statement parsers sit behind a pure `parseStatement(buffer, filename) -> ParsedTransaction[]` interface so heavy PDF parsing can be extracted to a Rust sidecar in Part 5 if needed.
- **Idempotency:** Re-uploading the exact same OFX/PDF file never creates duplicate transactions when committed.

---

## 5. Edge Cases & Error Handling
- **Non-divisible installments:** `10000` cents / `3` → `[3334, 3333, 3333]`, sum strictly equal to `10000`.
- **Unrecognized PDF layout:** Preview endpoint returns `422` with clear message (`"Layout PDF não reconhecido; envie um exemplo anonimizado para adicionar o adaptador"`) without crashing the server.
- **Cross-workspace delegated account write:** Allowed only if `account_delegations.can_write === true` for the active workspace; otherwise `403`.
- **Editing a past transaction's amount or account:** Must reverse the old delta and apply the new delta atomically inside one DB transaction.

---

## 6. Success Criteria
- **[SC-001]:** User can type `100x3 Cooper @cartao #supermercado` in `⌘K`, press `Enter`, and see 3 monthly installments (`1/3`, `2/3`, `3/3`) created and account balance updated.
- **[SC-002]:** Uploading a Nubank `.ofx` or `.xlsx` file flags already-imported entries as `DUPLICATE` and commits new ones with suggested categories.
- **[SC-003]:** Categorizing `"Cooper Supermercado"` once auto-suggests `Alimentação` on the next `"COOPER BLUMENAU"` entry.
- **[SC-004]:** `npm run typecheck`, `npm run build`, and `npm run test` pass with zero errors.
