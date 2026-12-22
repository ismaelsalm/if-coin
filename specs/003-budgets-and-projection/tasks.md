# Implementation Tasks (DeepSeek Execution Guide): Part 3 - Monthly Budgets, Recurring Bills & Projection Simulator

**Spec:** [`specs/003-budgets-and-projection/spec.md`](file:///c:/Projetos/me-accountant/specs/003-budgets-and-projection/spec.md)  
**Plan:** [`specs/003-budgets-and-projection/plan.md`](file:///c:/Projetos/me-accountant/specs/003-budgets-and-projection/plan.md)  

> **How to use with DeepSeek:** Execute tasks **in order (T3.1 → T3.7)**. Run each task's `Verify` command and mark `[x]` before advancing.

---

### Task T3.1 — Database Schema & Migration
- [ ] **Goal:** Add `monthly_budgets`, `recurring_rules`, `projection_scenarios`, and link `recurring_rule_id` / `recurring_month` on `ledger_entries`.
- **Files to edit:**
  - `packages/backend/src/db/schema.ts`
  - `packages/backend/src/db/seed.ts` (seed sample recurring rules & baseline projection scenario for Personal workspace)
- **Verify:**
  ```powershell
  npm --workspace=@ifcoin/backend run db:generate
  npm --workspace=@ifcoin/backend run typecheck
  ```

---

### Task T3.2 — Pure Projection & Runway Engine
- [ ] **Goal:** Implement deterministic integer-cents runway simulator with unit tests.
- **Files to create:**
  - `packages/backend/src/domain/projection.ts`
  - `packages/backend/tests/part3-projection.test.ts`
- **Instructions:**
  1. Implement `simulateRunway(input)` and `addMonths(monthKey, offset)` per `specs/003-budgets-and-projection/plan.md` Section 3.
  2. Test: `50k` starting cash, `500` earnings, `2k` spending, `+400` spending delta → verify exact `runwayMonths`, `redMonthKey`, baseline delta, sustainable (`null`) case, one-time shock, and cascading monthly overrides.
- **Verify:** `npm --workspace=@ifcoin/backend run test`.

---

### Task T3.3 — Repository Layer (`Drizzle` + `Memory`)
- [ ] **Goal:** Implement Budgets, Recurring Rules (including atomic `payRecurringRule`), Projection Context (aggregating future installments by `YYYY-MM`), and Scenarios CRUD in both repositories.
- **Files to edit:**
  - `packages/backend/src/repositories/types.ts`
  - `packages/backend/src/repositories/drizzle-repo.ts`
  - `packages/backend/src/repositories/memory-repo.ts`
- **Verify:** `npm --workspace=@ifcoin/backend run typecheck`.

---

### Task T3.4 — REST API Routes & Integration Tests
- [ ] **Goal:** Expose all Part 3 endpoints with Zod validation and `fastify.inject()` tests.
- **Files to edit/create:**
  - `packages/backend/src/routes/api.ts`
  - `packages/backend/tests/api-part3.test.ts`
- **Instructions:**
  1. Implement all endpoints listed in `specs/003-budgets-and-projection/plan.md` Section 4.
  2. Test: budget Planned vs Actual updates when expense is logged; recurring rule `pay` creates ledger entry and marks month paid; projection context includes Part 2 future installments; scenarios CRUD persists cleanly.
- **Verify:** `npm --workspace=@ifcoin/backend run typecheck; npm --workspace=@ifcoin/backend run test`.

---

### Task T3.5 — Frontend API, Store & Client Projection Helper
- [ ] **Goal:** Add Part 3 API calls, Pinia state/actions, and `<1ms` reactive client projection runner.
- **Files to create/edit:**
  - `packages/frontend/src/lib/projection.ts`
  - `packages/frontend/src/lib/api.ts`
  - `packages/frontend/src/stores/finance.ts`
- **Verify:** `npm --workspace=@ifcoin/frontend run typecheck`.

---

### Task T3.6 — Budgets, Recurring Bills & Envelopes Hub
- [ ] **Goal:** Upgrade `EnvelopesView.vue` into a clean tabbed/sectioned planning view covering **Orçamentos Mensais**, **Contas Recorrentes**, and **Envelopes Virtuais**.
- **Files to edit:**
  - `packages/frontend/src/views/EnvelopesView.vue`
- **Instructions:**
  1. Monthly selector (`YYYY-MM`) + "Copiar mês anterior" button + Planned vs. Actual table with `Sobrou` / `Estourou` badges and inline limit editing.
  2. Recurring bills list (`PAGO` vs `PENDENTE` badge, "+ Nova Recorrência" modal, 1-click "Lançar" button).
  3. Preserve existing Virtual Envelopes CRUD section.
- **Verify:** `npm --workspace=@ifcoin/frontend run typecheck`.

---

### Task T3.7 — Projection & Runway Simulator View + Final Gate
- [ ] **Goal:** Build `ProjectionView.vue` faithfully matching [`design/screens/projection_runway_simulator.html`](file:///c:/Projetos/me-accountant/design/screens/projection_runway_simulator.html) and wire `/projection`.
- **Files to create/edit:**
  - `packages/frontend/src/views/ProjectionView.vue`
  - `packages/frontend/src/router/index.ts`
- **Instructions:**
  1. Scenario controls card: `Caixa Inicial` (`Sincronizar Contas` checkbox), `Receita Mensal` + delta, `Gasto Mensal` + delta, `Despesa Pontual / Choque` + month selector, Scenario preset selector + Save/Delete buttons.
  2. Runway KPI banner: `Autonomia: N Meses`, `Fica no Vermelho em: Mês Ano`, and delta badge (`-7 meses vs Base`).
  3. Dynamic minimalist inline SVG chart (balance polyline + area gradient + red dashed `R$ 0` line).
  4. Inline-editable Month-by-Month report table where editing any numeric cell updates overrides and cascades downstream balances live; highlight the first red row.
- **Verify:**
  ```powershell
  npm run typecheck
  npm run build
  npm run test
  ```
