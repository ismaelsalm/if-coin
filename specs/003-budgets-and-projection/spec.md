# Feature Specification: Part 3 - Monthly Budgets, Recurring Bills & Projection Simulator

**Branch:** `specs/003-budgets-and-projection`  
**Status:** `APPROVED FOR IMPLEMENTATION`  
**Priority:** `P0 - Financial Planning & Runway`  
**Depends On:** Part 1 (`specs/001-core-foundation`), Part 2 (`specs/002-ledger-and-importer`)

---

## 1. Executive Summary & Problem Statement
With accounts (Part 1) and transactions/installments (Part 2) in place, **if-coin** needs forward-looking planning and decision support:
1. **Monthly Budgets (per Workspace):** Define monthly spending caps per category and compare Planned vs. Actual at month-end.
2. **Recurring Bills & Subscriptions:** Track fixed monthly income/expenses (rent, internet, salary, subscriptions) with due dates and 1-click posting to the ledger.
3. **Projection & Runway Simulator (*Meses até o Vermelho*):** Answer decision questions immediately—e.g. *"I have R$ 50k in accounts, R$ 2k planned spending, R$ 500 planned earnings; if I spend +R$ 400/month or make a one-time purchase of R$ X, how many months until I go into the red?"*

---

## 2. User Scenarios & Acceptance Criteria

### US-1: Workspace-Scoped Monthly Budgets
- *As a* user,
- *I want to* set monthly spending targets per category for the active workspace (e.g., `Alimentação: R$ 1.500,00`),
- *So that* I can track Planned vs. Actual spending and see what remains (`+R$ 180,00 Sobrou` or `-R$ 150,00 Estourou`).
- **Acceptance Criteria:**
  - [ ] Budgets are strictly isolated by `workspace_id` and `month_key` (`YYYY-MM`).
  - [ ] Actual spending sums non-void `EXPENSE` ledger entries in that workspace and month per category.
  - [ ] User can copy budgets from the previous month in one click.

### US-2: Recurring Bills & Subscriptions
- *As a* user,
- *I want to* register fixed monthly bills and earnings (name, account, category, `dueDay`, `amountCents`),
- *So that* I see which bills are still pending for the current month and can post them to the ledger with one click.
- **Acceptance Criteria:**
  - [ ] Supports both `EXPENSE` and `INCOME` recurring rules.
  - [ ] Displays monthly status (`PAGO` vs `PENDENTE`) by matching entries or explicit `Pay` action for the selected `YYYY-MM`.
  - [ ] Clicking **Lançar / Pagar** creates a real `ledger_entry` atomically and updates the account balance.

### US-3: Projection & Runway Simulator (*Meses até o Vermelho*)
- *As a* user,
- *I want* an interactive monthly projection report combining my real balances, recurring bills, and future credit-card installments with "What-If" overrides,
- *So that* I can see how many months I survive under different spending or one-time purchase scenarios.
- **Acceptance Criteria:**
  - [ ] `Sincronizar Contas` pulls current liquid cash (`CHECKING` + `SAVINGS` + `CASH` - open card debt, or configurable liquid base), recurring earnings/spending, and real scheduled future installments per month from `ledger_entries`.
  - [ ] Supports toggling off `Sincronizar Contas` to test hypothetical numbers (e.g., `R$ 50.000` starting cash, `R$ 500` earnings, `R$ 2.000` spending).
  - [ ] Live What-If controls: `earningsDeltaCents`, `spendingDeltaCents` (e.g., `+R$ 400,00`), and `oneTimeShockCents` in a chosen `shockMonth`.
  - [ ] Calculates exact **Runway (Months)** and **Zero-Crossing Month** (e.g., `Autonomia: 26 Meses`, `Fica no Vermelho em: Fev 2029`), plus **delta vs. Baseline** (`-7 meses vs Base`). If net monthly cashflow is non-negative and never drops below `0`, displays `Sustentável (∞)`.
  - [ ] Month-by-month report table (`Mês | Saldo Inicial | +Receitas | -Gasto Planejado | -Parcelas | -Simulação | Saldo Final`) allows **inline cell editing** per month, cascading recalculated balances to all subsequent months immediately.
  - [ ] Minimalist inline SVG chart plots projected balance trajectory against a red `R$ 0` threshold line.
  - [ ] Users can save, load, update, and delete named Scenarios (`Cenário Base`, `Gasto +400/mês`, `Comprar Carro`) per workspace.

---

## 3. Functional Requirements
- **[FR-012]:** All budget targets, recurring amounts, and projection math operate strictly in integer cents (`BIGINT` / safe integers).
- **[FR-013]:** Projection simulation runs deterministically up to a configurable horizon (default 60 months, max 120 months) so positive cashflow never loops infinitely.
- **[FR-014]:** Inline month overrides in a saved scenario persist in `month_overrides_json` without mutating real ledger entries.

---

## 4. Non-Functional Requirements
- **Zero Charting Bloat:** Projection chart uses pure inline SVG (matching [`design/screens/projection_runway_simulator.html`](file:///c:/Projetos/me-accountant/design/screens/projection_runway_simulator.html)) with zero external chart dependencies.
- **Instant Feedback:** Recalculating 60 months on every keystroke/cell edit takes `< 2ms` in pure TypeScript.
- **Dual Repository Parity:** `DrizzleIfcoinRepository` and `MemoryIfcoinRepository` must stay in complete parity.

---

## 5. Edge Cases & Error Handling
- **Already in the red at Month 0 (`startingCashCents < 0`):** Runway is `0 Meses` (immediate red).
- **Sustainable cashflow (`net >= 0` across horizon and no shock drops below 0):** Runway returns `null` (`Sustentável`), delta comparison handles `Sustentável` vs finite months cleanly without `NaN`.
- **Short months for recurring `dueDay`:** Clamp `dueDay` (29/30/31) using existing `clampCycleDay`.
- **Copy budget from empty previous month:** Returns `0` copied gracefully without error.

---

## 6. Success Criteria
- **[SC-001]:** Entering `50.000` starting cash, `500` earnings, `2.000` spending, and `+400` spending delta outputs `26` months runway (`-7` months vs `33`-month baseline) and highlights Month 27 in red (`-R$ 1.300,00` or exact calculated deficit).
- **[SC-002]:** Editing Month 3 inline in the projection table immediately cascades to Month 4..N and updates the SVG curve and Runway KPI.
- **[SC-003]:** Creating a monthly budget and logging an expense updates Planned vs. Actual bar and status badge (`Sobrou` / `Estourou`).
- **[SC-004]:** `npm run typecheck`, `npm run build`, and `npm run test` pass with zero errors.
