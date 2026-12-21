# Implementation Tasks (DeepSeek Execution Guide): Part 2 - Fast Ledger, Installments, Category Memory & Statement Importer

**Spec:** [`specs/002-ledger-and-importer/spec.md`](file:///c:/Projetos/me-accountant/specs/002-ledger-and-importer/spec.md)  
**Plan:** [`specs/002-ledger-and-importer/plan.md`](file:///c:/Projetos/me-accountant/specs/002-ledger-and-importer/plan.md)  

> **How to use with DeepSeek:** Execute tasks **in order (T2.1 → T2.9)**. Give DeepSeek ONLY the task card below + the referenced existing files so token usage stays minimal. Verify each task's check command before moving to the next.

---

### Task T2.1 — Database Schema & Migration
- [ ] **Goal:** Extend PostgreSQL/Drizzle schema for categories, payee rules, installment plans, and extended ledger entries.
- **Files to edit:**
  - `packages/backend/src/db/schema.ts`
  - `packages/backend/src/db/seed.ts`
- **Instructions:**
  1. Add `categories`, `payeeRules`, and `installmentPlans` tables per `specs/002-ledger-and-importer/plan.md` Section 2.
  2. Extend `ledgerEntries` with `occurredAt`, `categoryId`, `status` (`'CLEARED' | 'PENDING' | 'VOID'`), `installmentPlanId`, `installmentIndex`, `installmentTotal`, `transferGroupId`, `externalId`, `importHash`, `attachmentRef`.
  3. Add unique index `(accountId, importHash)` (partial or nullable-safe) on `ledgerEntries`.
  4. Update `seed.ts` to create default workspace categories (`Alimentação`, `Moradia`, `Casa / Móveis`, `Transporte`, `Saúde`, `Lazer`, `Renda`, `Investimentos`, `Transferência`).
- **Verify:**
  ```powershell
  npm --workspace=@ifcoin/backend run db:generate
  npm --workspace=@ifcoin/backend run typecheck
  ```

---

### Task T2.2 — Pure Domain Engines (`cli-parser`, `installments`, `categorizer`)
- [ ] **Goal:** Build zero-dependency pure TypeScript domain engines with comprehensive unit tests.
- **Files to create:**
  - `packages/backend/src/domain/cli-parser.ts`
  - `packages/backend/src/domain/installments.ts`
  - `packages/backend/src/domain/categorizer.ts`
  - `packages/backend/tests/part2-domain.test.ts`
- **Instructions:**
  1. `installments.ts`: Implement `splitInstallmentsCents(totalCents, count)` (remainder on index 0) and `computeInstallmentDates(purchaseDate, count, closingDay)` using `clampCycleDay` from `domain/finance.ts`.
  2. `cli-parser.ts`: Parse `100x3 Cooper @cartao #supermercado`, `300/3 Cooper @cartao`, `+5500 Salário @nubank #renda`.
  3. `categorizer.ts`: Implement `normalizeMerchant(raw)`, exact/substring rule matching, and `NaiveBayesClassifier` (Multinomial Naive Bayes with Laplace smoothing trained on workspace entries).
- **Verify:** `npm --workspace=@ifcoin/backend run test` (all new domain tests pass).

---

### Task T2.3 — Statement Importer Parsers (`OFX`, `XLSX`, `PDF`)
- [ ] **Goal:** Implement deterministic statement parsers and deduplication hash behind `BankStatementAdapter`.
- **Files to create:**
  - `packages/backend/src/domain/importer/types.ts`
  - `packages/backend/src/domain/importer/hash.ts`
  - `packages/backend/src/domain/importer/ofx-parser.ts`
  - `packages/backend/src/domain/importer/xlsx-parser.ts`
  - `packages/backend/src/domain/importer/pdf-parsers.ts`
  - `packages/backend/tests/importer.test.ts`
- **Instructions:**
  1. Install `@fastify/multipart`, `pdf-parse` (or `unpdf`), and `xlsx` in `@ifcoin/backend`.
  2. Implement `computeImportHash(accountId, occurredDateISO, amountCents, normalizedDesc, externalId?)` using Node `crypto.createHash('sha256')`.
  3. Implement `OfxAdapter` (handles SGML/XML `<STMTTRN>`).
  4. Implement `NubankXlsxAdapter` (handles `.xlsx`/`.csv`).
  5. Implement `NubankPdfAdapter`, `MercadoPagoPdfAdapter`, and `SicrediPdfAdapter` using clean line-based regex parsers against anonymized text fixtures in `packages/backend/tests/fixtures/`. *(Add real anonymized fixtures from user banks before finalizing bank-specific regexes!)*
- **Verify:** `npm --workspace=@ifcoin/backend run test`.

---

### Task T2.4 — Repository Extensions (`Drizzle` + `Memory`)
- [ ] **Goal:** Implement Part 2 data methods atomically in both `DrizzleIfcoinRepository` and `MemoryIfcoinRepository`.
- **Files to edit:**
  - `packages/backend/src/repositories/types.ts`
  - `packages/backend/src/repositories/drizzle-repo.ts`
  - `packages/backend/src/repositories/memory-repo.ts`
- **Instructions:**
  1. Implement `listCategories`, `createCategory`.
  2. Implement `queryLedger(workspaceId, userId, filters)` returning rows + `{ incomeCents, expenseCents, netCents }`.
  3. Implement `createLedgerEntry` (single + installment plan expansion), `createTransfer`, `updateLedgerEntry`, `voidLedgerEntry` — each updating `accounts.currentBalanceCents` atomically inside `db.transaction(...)` (checking `canWrite` for delegated accounts).
  4. Implement `suggestCategory(workspaceId, userId, description)` and `learnPayeeRule(workspaceId, description, categoryId)`.
  5. Implement `previewImport` (checks existing `importHash` / `externalId` + runs `suggestCategory`) and `commitImport` (inserts selected rows atomically + updates balance + learns rules).
- **Verify:** `npm --workspace=@ifcoin/backend run typecheck`.

---

### Task T2.5 — Backend REST Routes & API Integration Tests
- [ ] **Goal:** Expose Part 2 Fastify routes with Zod validation and write `fastify.inject()` tests.
- **Files to edit/create:**
  - `packages/backend/src/app.ts` (register `@fastify/multipart`)
  - `packages/backend/src/routes/api.ts`
  - `packages/backend/tests/api-part2.test.ts`
- **Instructions:**
  1. Implement all endpoints in `specs/002-ledger-and-importer/plan.md` Section 4.
  2. Test: CLI `100x3` creates 3 entries & updates balance; transfer keeps net worth unchanged; edit/void reverses old balance delta; OFX/XLSX preview detects duplicates on second run; category rule learned after commit.
- **Verify:** `npm --workspace=@ifcoin/backend run typecheck; npm --workspace=@ifcoin/backend run test`.

---

### Task T2.6 — Frontend API Client & Pinia Store Extensions
- [ ] **Goal:** Wire Part 2 endpoints into Vue state management.
- **Files to edit:**
  - `packages/frontend/src/lib/api.ts`
  - `packages/frontend/src/stores/finance.ts`
- **Instructions:**
  1. Add typed API methods for categories, filtered ledger, CLI/installments/transfers, category suggestion, and statement import preview/commit.
  2. Keep `accounts` & `summary` synced automatically after any ledger or import commit.
- **Verify:** `npm --workspace=@ifcoin/frontend run typecheck`.

---

### Task T2.7 — Spreadsheet Ledger View & Advanced/Installment Modal
- [ ] **Goal:** Build `LedgerView.vue` matching [`design/screens/ledger_spreadsheet.html`](file:///c:/Projetos/me-accountant/design/screens/ledger_spreadsheet.html) and wire `/ledger`.
- **Files to create/edit:**
  - `packages/frontend/src/views/LedgerView.vue`
  - `packages/frontend/src/components/ledger/AdvancedEntryDialog.vue`
  - `packages/frontend/src/router/index.ts`
- **Instructions:**
  1. Filter bar: Month selector, Account, Category, Search, View toggle (`Mensal` vs `Parcelamentos Agrupados`), `+ Importar Extrato`, `+ Avançado / Parcelamento`.
  2. Sticky top inline entry row: `Data | Conta | Descrição | Categoria | Parcela | Valor | Enter ↵` with `Tab` navigation and live category auto-suggestion while typing `Descrição`.
  3. Inline editable rows (click status badge to toggle `Compensado`/`Pendente`, edit category/description, soft-void action).
  4. Footer totals bar (`Entradas`, `Saídas`, `Líquido`) in `tabular-nums`.
- **Verify:** `npm --workspace=@ifcoin/frontend run typecheck`.

---

### Task T2.8 — Live `⌘K` CLI Quick-Entry Bar & Statement Import Dialog
- [ ] **Goal:** Upgrade the top `⌘K` bar to parse & submit transactions from anywhere, and build the import preview modal.
- **Files to create/edit:**
  - `packages/frontend/src/components/layout/AppShell.vue`
  - `packages/frontend/src/components/ledger/ImportStatementDialog.vue`
- **Instructions:**
  1. `AppShell.vue`: Typing in the `⌘K` input shows a compact live preview dropdown (`Valor | Parcelas | Conta | Categoria | Descrição`) and submits directly on `Enter` without leaving the current page.
  2. `ImportStatementDialog.vue`: Select target account + upload `.ofx` / `.xlsx` / `.csv` / `.pdf` → displays preview table with duplicate badges (`DUPLICADO` unchecked by default), category dropdowns pre-filled by `suggestCategory`, and "Importar Selecionados" button.
- **Verify:** `npm --workspace=@ifcoin/frontend run typecheck`.

---

### Task T2.9 — Final Quality Gate
- [ ] **Goal:** Full monorepo verification after all Part 2 tasks complete.
- **Verify:**
  ```powershell
  npm run typecheck
  npm run build
  npm run test
  ```
