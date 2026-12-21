import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeCents,
  clampCycleDay,
  computeReconciliationDiff,
  computeWorkspaceSummary,
  validateInitialBalance,
} from '../src/domain/finance.js';

describe('finance domain math', () => {
  it('rejects non-integer floating-point cents', () => {
    assert.throws(() => assertSafeCents(12.5), /safe integer/);
    assert.equal(assertSafeCents(1250), 1250);
  });

  it('prevents negative initial balance for CASH and SAVINGS but allows CREDIT_CARD', () => {
    assert.throws(() => validateInitialBalance('CASH', -100), /negative initial balance/);
    assert.throws(() => validateInitialBalance('SAVINGS', -1), /negative initial balance/);
    assert.doesNotThrow(() => validateInitialBalance('CREDIT_CARD', -215000));
    assert.doesNotThrow(() => validateInitialBalance('CHECKING', -5000));
  });

  it('clamps credit card cycle days for short months and leap years', () => {
    assert.equal(clampCycleDay(31, 2026, 1), 28); // Feb 2026
    assert.equal(clampCycleDay(31, 2024, 1), 29); // Feb 2024 (leap)
    assert.equal(clampCycleDay(31, 2026, 3), 30); // Apr 2026
    assert.equal(clampCycleDay(25, 2026, 11), 25); // Dec 2026
  });

  it('computes reconciliation diff accurately without float drift', () => {
    const missing = computeReconciliationDiff(150000, 142050);
    assert.equal(missing.diffCents, -7950);
    assert.equal(missing.status, 'MISSING_EXPENSE');

    const surplus = computeReconciliationDiff(150000, 165000);
    assert.equal(surplus.diffCents, 15000);
    assert.equal(surplus.status, 'UNRECORDED_INFLOW');

    const exact = computeReconciliationDiff(150000, 150000);
    assert.equal(exact.diffCents, 0);
    assert.equal(exact.status, 'RECONCILED');
  });

  it('computes workspace summary KPIs from account balances', () => {
    const summary = computeWorkspaceSummary([
      { type: 'CHECKING', currentBalanceCents: 842000 },
      { type: 'SAVINGS', currentBalanceCents: 1000000 },
      { type: 'CASH', currentBalanceCents: 42000 },
      { type: 'CREDIT_CARD', currentBalanceCents: -215000 },
      { type: 'INVESTMENT', currentBalanceCents: 3373000 },
    ]);

    assert.equal(summary.liquidCashCents, 1884000);
    assert.equal(summary.creditDebtCents, 215000);
    assert.equal(summary.investmentsCents, 3373000);
    assert.equal(summary.netWorthCents, 5042000);
  });
});
