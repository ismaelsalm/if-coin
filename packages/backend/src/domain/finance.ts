import type { AccountType } from '../db/schema.js';

export interface AccountBalanceSnapshot {
  type: AccountType;
  currentBalanceCents: number;
}

export interface WorkspaceSummary {
  netWorthCents: number;
  liquidCashCents: number;
  creditDebtCents: number;
  investmentsCents: number;
}

export interface ReconciliationResult {
  expectedCents: number;
  actualCents: number;
  diffCents: number;
  status: 'RECONCILED' | 'MISSING_EXPENSE' | 'UNRECORDED_INFLOW';
}

/**
 * Ensures a monetary value in minor units (cents) is a safe integer.
 */
export function assertSafeCents(value: number, label = 'amountCents'): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer in cents (received ${value})`);
  }
  return value;
}

/**
 * Validates opening balance rules per account type (Spec Edge Case: Cash/Savings cannot start negative).
 */
export function validateInitialBalance(type: AccountType, initialBalanceCents: number): void {
  assertSafeCents(initialBalanceCents, 'initialBalanceCents');
  if ((type === 'CASH' || type === 'SAVINGS') && initialBalanceCents < 0) {
    throw new Error(`${type} accounts cannot have a negative initial balance`);
  }
}

/**
 * Clamps a credit card closing or due day (1..31) to the actual last day of a given month.
 */
export function clampCycleDay(day: number, year: number, monthIndexZeroBased: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error(`Cycle day must be between 1 and 31 (received ${day})`);
  }
  const lastDayOfMonth = new Date(Date.UTC(year, monthIndexZeroBased + 1, 0)).getUTCDate();
  return Math.min(day, lastDayOfMonth);
}

/**
 * Computes expected vs actual balance difference without mutating the ledger.
 */
export function computeReconciliationDiff(
  expectedCents: number,
  actualCents: number
): ReconciliationResult {
  assertSafeCents(expectedCents, 'expectedCents');
  assertSafeCents(actualCents, 'actualCents');

  const diffCents = actualCents - expectedCents;
  let status: ReconciliationResult['status'] = 'RECONCILED';
  if (diffCents < 0) {
    status = 'MISSING_EXPENSE';
  } else if (diffCents > 0) {
    status = 'UNRECORDED_INFLOW';
  }

  return {
    expectedCents,
    actualCents,
    diffCents,
    status,
  };
}

/**
 * Computes KPI totals for an active workspace in integer cents.
 */
export function computeWorkspaceSummary(accounts: AccountBalanceSnapshot[]): WorkspaceSummary {
  let liquidCashCents = 0;
  let creditDebtCents = 0;
  let investmentsCents = 0;

  for (const acc of accounts) {
    assertSafeCents(acc.currentBalanceCents, 'currentBalanceCents');
    if (acc.type === 'CHECKING' || acc.type === 'SAVINGS' || acc.type === 'CASH') {
      liquidCashCents += acc.currentBalanceCents;
    } else if (acc.type === 'CREDIT_CARD') {
      // Credit card balances stored as negative when owing, or positive debt magnitude if >= 0?
      // Convention: negative currentBalanceCents represents debt (e.g., -215000 = R$ 2.150,00 owed).
      creditDebtCents += acc.currentBalanceCents < 0 ? Math.abs(acc.currentBalanceCents) : -acc.currentBalanceCents;
    } else if (acc.type === 'INVESTMENT') {
      investmentsCents += acc.currentBalanceCents;
    }
  }

  const netWorthCents = liquidCashCents + investmentsCents - creditDebtCents;

  return {
    netWorthCents,
    liquidCashCents,
    creditDebtCents,
    investmentsCents,
  };
}
