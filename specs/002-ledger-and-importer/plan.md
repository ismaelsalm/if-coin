# Technical Implementation Plan: Part 2 - Fast Ledger, Installments, Category Memory & Statement Importer

**Spec Reference:** [`specs/002-ledger-and-importer/spec.md`](file:///c:/Projetos/me-accountant/specs/002-ledger-and-importer/spec.md)  
**UI Reference:** [`design/screens/ledger_spreadsheet.html`](file:///c:/Projetos/me-accountant/design/screens/ledger_spreadsheet.html)  
**Status:** `APPROVED FOR IMPLEMENTATION`  

---

## 1. Architecture & File Map

Keep changes localized to the existing `@ifcoin/backend` and `@ifcoin/frontend` workspaces without introducing heavy frameworks.

### New / Updated Backend Files (`packages/backend/`)
```text
src/
├── db/
│   ├── schema.ts                  # Add categories, payee_rules, installment_plans; extend ledger_entries
│   └── seed.ts                    # Seed default categories per workspace
├── domain/
│   ├── cli-parser.ts              # Pure parser for "100x3 Cooper @cartao #supermercado"
│   ├── installments.ts            # Pure cent-splitting + credit-card cycle date generator
│   ├── categorizer.ts             # Normalizer + Rule matcher + Multinomial Naive Bayes classifier
│   └── importer/
│       ├── types.ts               # BankStatementAdapter & ParsedStatementRow interfaces
│       ├── hash.ts                # Deterministic SHA-256 deduplication hash
│       ├── ofx-parser.ts          # Pure TS OFX/SGML parser (Nubank & standard Brazilian OFX)
│       ├── xlsx-parser.ts         # SheetJS / read-excel-file adapter for Nubank XLSX/CSV
│       └── pdf-parsers.ts         # pdf-parse text extractor + Nubank / Mercado Pago / Sicredi adapters
├── repositories/
│   ├── types.ts                   # Extend IfcoinRepository with categories, ledger CRUD, installments, rules, imports
│   ├── drizzle-repo.ts            # ACID PostgreSQL implementation
│   └── memory-repo.ts             # Parity in-memory implementation for tests & --memory mode
└── routes/
    └── api.ts                     # Register Part 2 endpoints (categories, ledger, transfers, installments, imports)
```

### Lean Dependencies to Add (Backend Only)
* `@fastify/multipart` — standard Fastify file upload handler for `.ofx`, `.xlsx`, `.csv`, `.pdf`
* `xlsx` (or `exceljs` / `read-excel-file`) — lightweight `.xlsx` reader for Nubank spreadsheets *(prefer `read-excel-file` or `xlsx`)*
* `pdf-parse` (or `unpdf`) — lightweight PDF text extraction in Node.js

### New / Updated Frontend Files (`packages/frontend/src/`)
```text
src/
├── lib/api.ts                     # Add categories, ledger, installment, transfer, import endpoints
├── stores/finance.ts              # Add categories, filtered ledger rows, monthly totals, CLI & import actions
├── components/
│   ├── layout/AppShell.vue        # Wire live ⌘K CLI parser + confirmation preview popover
│   └── ledger/
│       ├── AdvancedEntryDialog.vue # Full modal: single/installment/transfer, category, notes, attachmentRef
│       └── ImportStatementDialog.vue # Upload OFX/XLSX/PDF, preview duplicates/suggestions, batch commit
└── views/
    └── LedgerView.vue             # Replace placeholder route /ledger matching design/screens/ledger_spreadsheet.html
```

---

## 2. Database Schema Extensions (Drizzle ORM / PostgreSQL)

Add to `packages/backend/src/db/schema.ts`:

```sql
CREATE TABLE categories (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'EXPENSE', -- 'EXPENSE' | 'INCOME' | 'TRANSFER'
  color         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, name)
);

CREATE TABLE payee_rules (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  normalized_pattern  TEXT NOT NULL,
  display_payee       TEXT NOT NULL,
  category_id         TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  hit_count           INT NOT NULL DEFAULT 1,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, normalized_pattern)
);

CREATE TABLE installment_plans (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  category_id         TEXT REFERENCES categories(id) ON DELETE SET NULL,
  description         TEXT NOT NULL,
  total_amount_cents  BIGINT NOT NULL, -- negative for expense
  installment_count   INT NOT NULL,
  start_date          DATE NOT NULL,
  created_by_id       TEXT NOT NULL REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Extend `ledger_entries` in `schema.ts`:
* `occurred_at`: `timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow()` (transaction date, distinct from `created_at` audit timestamp)
* `category_id`: `text('category_id').references(() => categories.id, { onDelete: 'set null' })`
* `status`: `text('status').notNull().default('CLEARED')` (`'CLEARED' | 'PENDING' | 'VOID'`)
* `installment_plan_id`: `text('installment_plan_id').references(() => installmentPlans.id, { onDelete: 'cascade' })`
* `installment_index`: `integer('installment_index')`
* `installment_total`: `integer('installment_total')`
* `transfer_group_id`: `text('transfer_group_id')`
* `external_id`: `text('external_id')` (e.g., OFX `FITID`)
* `import_hash`: `text('import_hash')` (unique per `account_id` when non-null to prevent duplicate imports)
* `attachment_ref`: `text('attachment_ref')` (local file path or URL)

---

## 3. Core Algorithms (Pure Functions — Easy for DeepSeek + Unit Tests)

1. **`splitInstallmentsCents(totalCents: number, count: number): number[]`**
   * Uses `Math.trunc(totalCents / count)` and distributes `totalCents - base * count` (+1 or -1 cent per item from index `0`) so `sum === totalCents` always.
   * Date generator checks `account.closingDay`: if purchase day `> closingDay`, `1/N` shifts to next month; each subsequent `k/N` increments month using `clampCycleDay`.

2. **`parseCliCommand(input: string, accounts, categories)`**
   * Supports:
     * `100x3 Cooper @cartao #supermercado` → `installmentCount: 3`, `perInstallmentCents: -10000`, `totalCents: -30000`
     * `300/3 Cooper @cartao #supermercado` → `installmentCount: 3`, `totalCents: -30000`
     * `+5500 Salário @nubank #renda` → `amountCents: +550000`
     * `500 @corrente -> @xp` (or modal) → transfer
   * Fuzzy-matches `@token` against `account.name` / `account.institution` and `#token` against `category.name`.

3. **`Categorizer` (`normalizeMerchant`, `matchRule`, `NaiveBayesClassifier`)**
   * `normalizeMerchant(raw)`: lowercases, strips accents (`NFD`), removes `PARC \d+/\d+`, dates (`\d{2}/\d{2}`), `PIX ENVIADO`, `COMPRA CARTAO`, punctuation, and extra spaces.
   * `suggestCategory(workspaceId, description)`:
     1. Exact or substring match in `payee_rules` (highest `hit_count` wins) → `confidence: 1.0`, `source: 'RULE'`.
     2. Multinomial Naive Bayes over tokenized descriptions of existing categorized `ledger_entries` in that workspace (Laplace smoothing `alpha = 1`) → returns top category if probability `>= 0.45`, `source: 'ML_NAIVE_BAYES'`.

4. **`BankStatementAdapter` (Importer)**
   * Universal `OfxAdapter`: parses `<STMTTRN>` blocks (`TRNAMT`, `DTPOSTED`, `FITID`, `MEMO`/`NAME`).
   * `NubankXlsxAdapter`: reads `.xlsx`/`.csv` rows (`Data`, `Valor`, `Identificador`, `Descrição`).
   * `NubankPdfAdapter`, `MercadoPagoPdfAdapter`, `SicrediPdfAdapter`: regex/line parsers isolated per bank against real anonymized text fixtures in `tests/fixtures/`.

---

## 4. API Contracts

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/categories` | List categories in active workspace |
| `POST` | `/api/v1/categories` | Create category (`name`, `kind`, `color`) |
| `GET` | `/api/v1/ledger` | Filterable ledger (`month`, `accountId`, `categoryId`, `search`, `groupInstallments`) + totals |
| `POST` | `/api/v1/ledger` | Create single entry, installment plan (`installmentCount > 1`), or `cli` command |
| `POST` | `/api/v1/ledger/transfer` | Atomic two-leg transfer (`fromAccountId`, `toAccountId`, `amountCents`, `occurredAt`, `description`) |
| `PATCH` | `/api/v1/ledger/:id` | Inline cell update (`description`, `categoryId`, `amountCents`, `status`, `occurredAt`) + atomic balance delta |
| `DELETE` | `/api/v1/ledger/:id` | Soft-void entry (`status = 'VOID'`) and reverse account balance delta |
| `POST` | `/api/v1/categorize/suggest` | Predict `{ categoryId, categoryName, confidence, source }` for live grid/CLI autocomplete |
| `POST` | `/api/v1/imports/preview` | Multipart upload (`file`, `accountId`, optional `bankHint`) → returns parsed rows + `isDuplicate` + suggested category |
| `POST` | `/api/v1/imports/commit` | Commits reviewed non-duplicate rows atomically, updates balance, and upserts `payee_rules` |

---

## 5. Constitution Check
- [x] **Integer Cents Only:** `splitInstallmentsCents` and `parseCliCommand` operate strictly in safe integer cents.
- [x] **Atomic Balance Integrity:** Ledger writes/edits/voids/imports wrap entry mutation + `accounts.current_balance_cents` update in one SQL transaction.
- [x] **Auditability:** Deletions soft-void (`status = 'VOID'`) instead of hard-deleting.
- [x] **Anti-Bloat:** Pure TS Naive Bayes + adapter pattern (< 150 lines each); zero Python/ML server bloat.
