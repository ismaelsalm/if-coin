# Technical Implementation Plan: Part 3 - Monthly Budgets, Recurring Bills & Projection Simulator

**Spec Reference:** [`specs/003-budgets-and-projection/spec.md`](file:///c:/Projetos/me-accountant/specs/003-budgets-and-projection/spec.md)  
**UI Reference:** [`design/screens/projection_runway_simulator.html`](file:///c:/Projetos/me-accountant/design/screens/projection_runway_simulator.html)  
**Status:** `APPROVED FOR IMPLEMENTATION`  

---

## 1. Architecture & File Map

Zero new npm dependencies required. Reuse existing integer-cent helpers, `clampCycleDay`, `formatCents`, `parseCentsInput`, and `UiButton` / `UiBadge` / `UiDialog`.

### Backend (`packages/backend/src/`)
```text
src/
├── db/
│   └── schema.ts                  # Add monthly_budgets, recurring_rules, projection_scenarios
├── domain/
│   └── projection.ts              # Pure simulateRunway() engine (shared math, zero deps)
├── repositories/
│   ├── types.ts                   # Add Budget, RecurringRule, ProjectionScenario DTOs & repo methods
│   ├── drizzle-repo.ts            # PostgreSQL implementations
│   └── memory-repo.ts             # In-memory parity + seeded demo recurring/budgets/scenarios
└── routes/
    └── api.ts                     # Register Part 3 endpoints
```

### Frontend (`packages/frontend/src/`)
```text
src/
├── lib/
│   ├── api.ts                     # Part 3 typed endpoints
│   └── projection.ts              # Client-side pure simulateRunway() (instant <1ms UI updates)
├── stores/finance.ts              # Budgets, recurring rules, projection context & scenarios state
├── views/
│   ├── EnvelopesView.vue          # Upgrade into Budgets, Recurring Bills & Envelopes workspace hub
│   └── ProjectionView.vue         # Replace /projection placeholder matching Stitch mockup
└── router/index.ts                # Wire /projection -> ProjectionView.vue
```

---

## 2. Database Schema Extensions (`packages/backend/src/db/schema.ts`)

```sql
CREATE TABLE monthly_budgets (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category_id   TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  month_key     TEXT NOT NULL, -- 'YYYY-MM'
  limit_cents   BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, category_id, month_key)
);

CREATE TABLE recurring_rules (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  category_id   TEXT REFERENCES categories(id) ON DELETE SET NULL,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'EXPENSE', -- 'EXPENSE' | 'INCOME'
  amount_cents  BIGINT NOT NULL,                 -- positive magnitude; sign derived from kind
  due_day       INT NOT NULL,                    -- 1..31
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE projection_scenarios (
  id                      TEXT PRIMARY KEY,
  workspace_id            TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name                    TEXT NOT NULL,
  sync_accounts           BOOLEAN NOT NULL DEFAULT TRUE,
  starting_cash_cents     BIGINT NOT NULL DEFAULT 0,
  monthly_earnings_cents  BIGINT NOT NULL DEFAULT 0,
  monthly_spending_cents  BIGINT NOT NULL DEFAULT 0,
  earnings_delta_cents    BIGINT NOT NULL DEFAULT 0,
  spending_delta_cents    BIGINT NOT NULL DEFAULT 0,
  one_time_shock_cents    BIGINT NOT NULL DEFAULT 0,
  shock_month             TEXT,                  -- 'YYYY-MM' | null
  month_overrides_json    TEXT NOT NULL DEFAULT '{}',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, name)
);
```

Also optionally link posted recurring entries cleanly:
* Add `recurring_rule_id TEXT REFERENCES recurring_rules(id) ON DELETE SET NULL` and `recurring_month TEXT` (`YYYY-MM`) on `ledger_entries` so marking a recurring bill paid in `2026-12` is accurately tracked without brittle string matching!

---

## 3. Pure Projection Engine (`domain/projection.ts`)

```ts
export interface MonthlyOverride {
  startCents?: number;
  earningsCents?: number;
  plannedSpendCents?: number;
  installmentsCents?: number;
  simulationDeltaCents?: number; // positive = extra spending/shock
}

export interface ProjectionInput {
  startMonth: string; // 'YYYY-MM'
  horizonMonths: number; // default 48, max 120
  startingCashCents: number;
  monthlyEarningsCents: number;
  monthlySpendingCents: number; // positive magnitude
  earningsDeltaCents: number;   // +/- delta
  spendingDeltaCents: number;   // positive = extra spend
  oneTimeShockCents: number;    // positive = extra spend in shockMonth
  shockMonth: string | null;
  scheduledInstallmentsByMonth: Record<string, number>; // positive magnitude owed per YYYY-MM
  overrides: Record<string, MonthlyOverride>;
}
```

For each month index `i = 0 .. horizonMonths - 1` (`monthKey` = `addMonths(startMonth, i)`):
1. `start = override.startCents ?? prevEnd` (`startingCashCents` for `i === 0`)
2. `earnings = override.earningsCents ?? (monthlyEarningsCents + earningsDeltaCents)`
3. `plannedSpend = override.plannedSpendCents ?? monthlySpendingCents`
4. `installments = override.installmentsCents ?? (scheduledInstallmentsByMonth[monthKey] ?? 0)`
5. `simulation = override.simulationDeltaCents ?? (spendingDeltaCents + (shockMonth === monthKey ? oneTimeShockCents : 0))`
6. `end = start + earnings - plannedSpend - installments - simulation`
7. First index where `end < 0` records `redMonthIndex = i`, `redMonthKey = monthKey`.
8. `runwayMonths`: number of full months survived before `end < 0` (`i` if `end < 0` on month `i`, or `null` if never `< 0` within horizon).
9. Compare against Baseline run (same inputs with `earningsDeltaCents = 0`, `spendingDeltaCents = 0`, `oneTimeShockCents = 0`, `overrides = {}`) to produce `deltaMonthsVsBase`.

---

## 4. API Contracts

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/budgets?month=YYYY-MM` | List categories with `limitCents` + actual `spentCents` for active workspace |
| `PUT` | `/api/v1/budgets` | Upsert `{ categoryId, monthKey, limitCents }` |
| `POST` | `/api/v1/budgets/copy-previous` | Copy budgets from `monthKey - 1` into `monthKey` (if target empty or overwrite flag) |
| `GET` | `/api/v1/recurring` | List recurring rules + paid status for `?month=YYYY-MM` |
| `POST` | `/api/v1/recurring` | Create recurring rule |
| `PUT` | `/api/v1/recurring/:id` | Update recurring rule |
| `DELETE` | `/api/v1/recurring/:id` | Delete recurring rule |
| `POST` | `/api/v1/recurring/:id/pay` | Create real `ledger_entry` for `{ monthKey }` and update account balance atomically |
| `GET` | `/api/v1/projection/context` | Returns `{ startingCashCents, recurringEarningsCents, recurringSpendingCents, scheduledInstallmentsByMonth }` |
| `GET` | `/api/v1/projection/scenarios` | List saved scenarios for active workspace |
| `POST` | `/api/v1/projection/scenarios` | Create or upsert saved scenario |
| `PUT` | `/api/v1/projection/scenarios/:id` | Update scenario |
| `DELETE` | `/api/v1/projection/scenarios/:id` | Delete scenario |
