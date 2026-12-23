import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROJECTION_HORIZON_MONTHS,
  MAX_PROJECTION_HORIZON_MONTHS,
  addMonths,
  simulateRunway,
  type ProjectionInput,
} from '../src/domain/projection.js';

function baseInput(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  return {
    startMonth: '2026-12',
    horizonMonths: 60,
    startingCashCents: 5_000_000,
    monthlyEarningsCents: 50_000,
    monthlySpendingCents: 200_000,
    earningsDeltaCents: 0,
    spendingDeltaCents: 0,
    oneTimeShockCents: 0,
    shockMonth: null,
    scheduledInstallmentsByMonth: {},
    overrides: {},
    ...overrides,
  };
}

describe('addMonths', () => {
  it('adds and subtracts months across year boundaries', () => {
    assert.equal(addMonths('2026-12', 0), '2026-12');
    assert.equal(addMonths('2026-12', 1), '2027-01');
    assert.equal(addMonths('2026-12', 26), '2029-02');
    assert.equal(addMonths('2026-12', 33), '2029-09');
    assert.equal(addMonths('2026-01', 12), '2027-01');
    assert.equal(addMonths('2026-01', -1), '2025-12');
    assert.equal(addMonths('2026-01', -13), '2024-12');
    assert.equal(addMonths('2026-12', 120), '2036-12');
  });

  it('rejects malformed month keys and non-integer offsets', () => {
    assert.throws(() => addMonths('2026-13', 1), /YYYY-MM/);
    assert.throws(() => addMonths('2026-00', 1), /YYYY-MM/);
    assert.throws(() => addMonths('2026-1', 1), /YYYY-MM/);
    assert.throws(() => addMonths('2026-12', 1.5), /integer/);
  });
});

describe('simulateRunway', () => {
  it('SC-001: 50k cash, 500 earnings, 2k spending, +400 delta -> 26 months and -7 vs 33-month baseline', () => {
    const result = simulateRunway(baseInput({ spendingDeltaCents: 40_000 }));

    assert.equal(result.runwayMonths, 26);
    assert.equal(result.redMonthIndex, 26);
    assert.equal(result.redMonthKey, '2029-02');
    assert.equal(result.months.length, 60);
    assert.equal(result.months[26].monthKey, '2029-02');
    assert.equal(result.months[26].isRed, true);
    assert.equal(result.months[25].endCents, 60_000);
    assert.equal(result.months[26].endCents, -130_000);

    assert.equal(result.baselineRunwayMonths, 33);
    assert.equal(result.baselineRedMonthKey, '2029-09');
    assert.equal(result.deltaMonthsVsBase, -7);
  });

  it('defaults the horizon to 60 months and honors a custom horizon up to 120', () => {
    const defaulted = simulateRunway(baseInput({ horizonMonths: undefined }));
    assert.equal(DEFAULT_PROJECTION_HORIZON_MONTHS, 60);
    assert.equal(defaulted.horizonMonths, 60);
    assert.equal(defaulted.months.length, 60);

    const short = simulateRunway(baseInput({ horizonMonths: 5 }));
    assert.equal(short.months.length, 5);
    // With a 5-month horizon the balance never goes negative within the window.
    assert.equal(short.runwayMonths, null);
    assert.equal(short.redMonthKey, null);
    assert.equal(short.redMonthIndex, null);
    assert.ok(short.months.every((row) => row.isRed === false));

    const long = simulateRunway(baseInput({ horizonMonths: MAX_PROJECTION_HORIZON_MONTHS }));
    assert.equal(long.months.length, 120);
    assert.equal(long.runwayMonths, 33);
  });

  it('returns null runway (Sustentável) for non-negative cashflow and handles baseline comparisons without NaN', () => {
    // Scenario sustainable, baseline also sustainable.
    const bothSustainable = simulateRunway(
      baseInput({ startingCashCents: 500_000, monthlyEarningsCents: 200_000, monthlySpendingCents: 100_000 })
    );
    assert.equal(bothSustainable.runwayMonths, null);
    assert.equal(bothSustainable.redMonthKey, null);
    assert.equal(bothSustainable.baselineRunwayMonths, null);
    assert.equal(bothSustainable.deltaMonthsVsBase, null);
    assert.ok(bothSustainable.months.every((row) => row.endCents >= 0));

    // Scenario sustainable, baseline finite -> numeric delta is not defined, never NaN.
    const rescue = simulateRunway(
      baseInput({ startingCashCents: 1_000_000, earningsDeltaCents: 150_000 })
    );
    assert.equal(rescue.runwayMonths, null);
    assert.equal(rescue.baselineRunwayMonths, 6);
    assert.equal(rescue.baselineRedMonthKey, '2027-06');
    assert.equal(rescue.deltaMonthsVsBase, null);

    // Scenario finite, baseline sustainable -> numeric delta is not defined, never NaN.
    const sabotage = simulateRunway(
      baseInput({
        startingCashCents: 100_000,
        monthlyEarningsCents: 150_000,
        monthlySpendingCents: 100_000,
        spendingDeltaCents: 100_000,
      })
    );
    assert.equal(sabotage.runwayMonths, 2);
    assert.equal(sabotage.baselineRunwayMonths, null);
    assert.equal(sabotage.deltaMonthsVsBase, null);
  });

  it('applies a one-time shock only in the chosen month', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 1_000_000,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 100_000,
        oneTimeShockCents: 500_000,
        shockMonth: '2027-03',
      })
    );

    const march = result.months.find((row) => row.monthKey === '2027-03')!;
    assert.equal(march.simulationDeltaCents, 500_000);
    assert.equal(march.endCents, 100_000);
    assert.equal(result.months[2].simulationDeltaCents, 0);
    assert.equal(result.months[4].simulationDeltaCents, 0);
    // Without the shock the money would last 10 months; the shock cuts it to 5.
    assert.equal(result.runwayMonths, 5);
    assert.equal(result.redMonthIndex, 5);
    assert.equal(result.redMonthKey, '2027-05');
    assert.equal(result.baselineRunwayMonths, 10);
    assert.equal(result.deltaMonthsVsBase, -5);
  });

  it('treats spending and earning deltas as recurring monthly adjustments', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 1_000_000,
        monthlyEarningsCents: 100_000,
        monthlySpendingCents: 100_000,
        earningsDeltaCents: 20_000,
        spendingDeltaCents: 50_000,
        horizonMonths: 12,
      })
    );
    const row = result.months[0];
    assert.equal(row.earningsCents, 120_000);
    assert.equal(row.plannedSpendCents, 100_000);
    assert.equal(row.simulationDeltaCents, 50_000);
    assert.equal(row.endCents, 970_000);
    assert.equal(result.months[1].startCents, 970_000);
  });

  it('subtracts scheduled installments per month from ledger-shaped data', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 1_000_000,
        monthlyEarningsCents: 100_000,
        monthlySpendingCents: 100_000,
        scheduledInstallmentsByMonth: { '2026-12': 150_000, '2027-01': 50_000 },
      })
    );

    assert.equal(result.months[0].installmentsCents, 150_000);
    assert.equal(result.months[0].endCents, 850_000);
    assert.equal(result.months[1].installmentsCents, 50_000);
    assert.equal(result.months[1].endCents, 800_000);
    assert.equal(result.months[2].installmentsCents, 0);
    assert.equal(result.months[2].endCents, 800_000);
    assert.equal(result.runwayMonths, null);
  });

  it('cascades monthly overrides to every subsequent month', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 1_000_000,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 100_000,
        overrides: { '2027-02': { startCents: 5_000_000 } },
      })
    );

    assert.equal(result.months[1].endCents, 800_000);
    assert.equal(result.months[2].startCents, 5_000_000);
    assert.equal(result.months[2].endCents, 4_900_000);
    assert.equal(result.months[3].startCents, 4_900_000);
    // 50 full months at -100k after the reset, then negative on month index 52.
    assert.equal(result.months[51].endCents, 0);
    assert.equal(result.months[52].endCents, -100_000);
    assert.equal(result.runwayMonths, 52);
    assert.equal(result.redMonthKey, addMonths('2026-12', 52));
    assert.equal(result.baselineRunwayMonths, 10);
    assert.equal(result.deltaMonthsVsBase, 42);
  });

  it('applies per-month overrides for earnings, planned spend, installments and simulation delta', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 1_000_000,
        monthlyEarningsCents: 100_000,
        monthlySpendingCents: 100_000,
        spendingDeltaCents: 10_000,
        oneTimeShockCents: 500_000,
        shockMonth: '2027-01',
        scheduledInstallmentsByMonth: { '2027-01': 25_000, '2027-02': 25_000 },
        overrides: {
          '2027-01': {
            earningsCents: 300_000,
            plannedSpendCents: 40_000,
            installmentsCents: 0,
            simulationDeltaCents: 0,
          },
          '2027-02': { plannedSpendCents: 0 },
        },
      })
    );

    const jan = result.months[1];
    assert.equal(jan.startCents, 990_000);
    assert.equal(jan.earningsCents, 300_000);
    assert.equal(jan.plannedSpendCents, 40_000);
    assert.equal(jan.installmentsCents, 0);
    assert.equal(jan.simulationDeltaCents, 0);
    assert.equal(jan.endCents, 1_250_000);

    // Override only touches the keyed month; the next month falls back to defaults.
    const feb = result.months[2];
    assert.equal(feb.startCents, 1_250_000);
    assert.equal(feb.earningsCents, 100_000);
    assert.equal(feb.plannedSpendCents, 0);
    assert.equal(feb.installmentsCents, 25_000);
    assert.equal(feb.simulationDeltaCents, 10_000);
    assert.equal(feb.endCents, 1_315_000);

    const mar = result.months[3];
    assert.equal(mar.startCents, 1_315_000);
    assert.equal(mar.plannedSpendCents, 100_000);
    assert.equal(mar.installmentsCents, 0);
    assert.equal(mar.endCents, 1_305_000);
  });

  it('reports immediate red (0 months) when starting cash is already negative', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: -1,
        monthlyEarningsCents: 1_000_000,
        monthlySpendingCents: 0,
      })
    );
    assert.equal(result.runwayMonths, 0);
    assert.equal(result.redMonthIndex, 0);
    assert.equal(result.redMonthKey, '2026-12');
    assert.equal(result.months[0].isRed, true);
    assert.equal(result.months[0].endCents, 999_999);
  });

  it('never flags a red row when the balance lands exactly on zero', () => {
    const result = simulateRunway(
      baseInput({
        startingCashCents: 400_000,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 100_000,
      })
    );
    assert.equal(result.months[3].endCents, 0);
    assert.equal(result.months[4].endCents, -100_000);
    assert.equal(result.runwayMonths, 4);
    assert.equal(result.redMonthKey, '2027-04');
    assert.equal(result.months.filter((row) => row.isRed).length, 1);
  });

  it('rejects unsafe cents, invalid months, and out-of-range horizons', () => {
    assert.throws(() => simulateRunway(baseInput({ startingCashCents: 10.5 })), /safe integer/);
    assert.throws(
      () =>
        simulateRunway(
          baseInput({
            startingCashCents: Number.MAX_SAFE_INTEGER,
            monthlyEarningsCents: 1_000_000,
            monthlySpendingCents: 0,
          })
        ),
      /safe integer/
    );
    assert.throws(() => simulateRunway(baseInput({ startMonth: '2026-13' })), /YYYY-MM/);
    assert.throws(() => simulateRunway(baseInput({ shockMonth: 'bad' })), /YYYY-MM/);
    assert.throws(() => simulateRunway(baseInput({ horizonMonths: 0 })), /positive integer/);
    assert.throws(() => simulateRunway(baseInput({ horizonMonths: 121 })), /cannot exceed 120/);
    assert.throws(
      () => simulateRunway(baseInput({ scheduledInstallmentsByMonth: { '2026-12': 1.5 } })),
      /safe integer/
    );
    assert.throws(
      () => simulateRunway(baseInput({ overrides: { '2026-12': { startCents: 0.1 } } })),
      /safe integer/
    );
  });
});
