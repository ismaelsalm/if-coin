/**
 * Client-side pure runway simulator ("Meses até o Vermelho").
 *
 * Mirrors `packages/backend/src/domain/projection.ts` so every keystroke and
 * inline cell edit recalculates instantly without a network round trip.
 * All math is integer cents (safe integers); no dependencies, no clock, no I/O.
 */

export const DEFAULT_PROJECTION_HORIZON_MONTHS = 60;
export const MAX_PROJECTION_HORIZON_MONTHS = 120;

const MONTH_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface MonthlyOverride {
  /** Overrides the starting balance for this month (and therefore cascades forward). */
  startCents?: number;
  earningsCents?: number;
  plannedSpendCents?: number;
  installmentsCents?: number;
  /** Positive = extra spending/shock. */
  simulationDeltaCents?: number;
}

export interface ProjectionInput {
  /** First month of the simulation, `YYYY-MM`. */
  startMonth: string;
  /** Number of months to project. Defaults to 60, capped at 120. */
  horizonMonths?: number;
  startingCashCents: number;
  monthlyEarningsCents: number;
  /** Positive magnitude. */
  monthlySpendingCents: number;
  /** Signed delta applied to every month's earnings. */
  earningsDeltaCents: number;
  /** Positive = extra spend applied to every month. */
  spendingDeltaCents: number;
  /** Positive = extra spend applied once, in `shockMonth`. */
  oneTimeShockCents: number;
  shockMonth: string | null;
  /** Positive magnitude owed per `YYYY-MM`. */
  scheduledInstallmentsByMonth: Record<string, number>;
  overrides: Record<string, MonthlyOverride>;
}

export interface ProjectionMonthRow {
  index: number;
  monthKey: string;
  startCents: number;
  earningsCents: number;
  plannedSpendCents: number;
  installmentsCents: number;
  simulationDeltaCents: number;
  endCents: number;
  /** True only for the first month at/below zero (the zero-crossing row). */
  isRed: boolean;
}

export interface ProjectionResult {
  startMonth: string;
  horizonMonths: number;
  months: ProjectionMonthRow[];
  /** Full months survived before the balance goes negative; `null` = sustainable. */
  runwayMonths: number | null;
  redMonthIndex: number | null;
  redMonthKey: string | null;
  baselineRunwayMonths: number | null;
  baselineRedMonthKey: string | null;
  /**
   * `runwayMonths - baselineRunwayMonths` when both are finite.
   * `null` when either run is sustainable (not numerically comparable).
   */
  deltaMonthsVsBase: number | null;
}

/** Returns the month key `offset` months before/after `monthKey` (`YYYY-MM`). */
export function addMonths(monthKey: string, offset: number): string {
  const match = MONTH_KEY_PATTERN.exec(monthKey);
  if (!match) {
    throw new RangeError(`monthKey must use YYYY-MM format (received "${monthKey}")`);
  }
  if (!Number.isInteger(offset)) {
    throw new RangeError(`Month offset must be an integer (received ${offset})`);
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const absolute = year * 12 + monthIndex + offset;
  const nextYear = Math.floor(absolute / 12);
  const nextMonth = absolute - nextYear * 12 + 1;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
}

export function isValidMonthKey(value: string): boolean {
  return MONTH_KEY_PATTERN.test(value);
}

function assertMonthKey(value: string, label: string): void {
  if (!isValidMonthKey(value)) {
    throw new RangeError(`${label} must use YYYY-MM format (received "${value}")`);
  }
}

function assertOptionalCents(value: number | undefined, label: string): void {
  if (value !== undefined && !Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer in cents (received ${value})`);
  }
}

function validateInput(input: ProjectionInput, horizonMonths: number): void {
  assertMonthKey(input.startMonth, 'startMonth');
  if (input.shockMonth !== null) assertMonthKey(input.shockMonth, 'shockMonth');

  assertOptionalCents(input.startingCashCents, 'startingCashCents');
  assertOptionalCents(input.monthlyEarningsCents, 'monthlyEarningsCents');
  assertOptionalCents(input.monthlySpendingCents, 'monthlySpendingCents');
  assertOptionalCents(input.earningsDeltaCents, 'earningsDeltaCents');
  assertOptionalCents(input.spendingDeltaCents, 'spendingDeltaCents');
  assertOptionalCents(input.oneTimeShockCents, 'oneTimeShockCents');

  for (const [month, cents] of Object.entries(input.scheduledInstallmentsByMonth)) {
    assertMonthKey(month, 'scheduledInstallmentsByMonth key');
    assertOptionalCents(cents, `scheduledInstallmentsByMonth["${month}"]`);
  }
  for (const [month, override] of Object.entries(input.overrides)) {
    assertMonthKey(month, 'overrides key');
    assertOptionalCents(override.startCents, `overrides["${month}"].startCents`);
    assertOptionalCents(override.earningsCents, `overrides["${month}"].earningsCents`);
    assertOptionalCents(override.plannedSpendCents, `overrides["${month}"].plannedSpendCents`);
    assertOptionalCents(override.installmentsCents, `overrides["${month}"].installmentsCents`);
    assertOptionalCents(
      override.simulationDeltaCents,
      `overrides["${month}"].simulationDeltaCents`
    );
  }

  if (!Number.isSafeInteger(horizonMonths) || horizonMonths < 1) {
    throw new RangeError('horizonMonths must be a positive integer');
  }
  if (horizonMonths > MAX_PROJECTION_HORIZON_MONTHS) {
    throw new RangeError(`horizonMonths cannot exceed ${MAX_PROJECTION_HORIZON_MONTHS}`);
  }
}

function simulateMonths(
  input: ProjectionInput,
  horizonMonths: number,
  useWhatIf: boolean
): { months: ProjectionMonthRow[]; redMonthIndex: number | null } {
  const overrides = useWhatIf ? input.overrides : {};
  const earningsDelta = useWhatIf ? input.earningsDeltaCents : 0;
  const spendingDelta = useWhatIf ? input.spendingDeltaCents : 0;
  const shockCents = useWhatIf ? input.oneTimeShockCents : 0;
  const scheduled = input.scheduledInstallmentsByMonth;
  const recurringEarnings = input.monthlyEarningsCents + earningsDelta;

  // Already in the red at month 0: immediate zero-crossing, regardless of what happens later.
  let redMonthIndex: number | null = input.startingCashCents < 0 ? 0 : null;

  const months: ProjectionMonthRow[] = [];
  let previousEnd = input.startingCashCents;

  for (let index = 0; index < horizonMonths; index += 1) {
    const monthKey = addMonths(input.startMonth, index);
    const override: MonthlyOverride = overrides[monthKey] ?? {};

    const startCents =
      override.startCents ?? (index === 0 ? input.startingCashCents : previousEnd);
    const earningsCents = override.earningsCents ?? recurringEarnings;
    const plannedSpendCents = override.plannedSpendCents ?? input.monthlySpendingCents;
    const installmentsCents = override.installmentsCents ?? scheduled[monthKey] ?? 0;
    const simulationDeltaCents =
      override.simulationDeltaCents ??
      spendingDelta + (input.shockMonth === monthKey ? shockCents : 0);

    const endCents =
      startCents + earningsCents - plannedSpendCents - installmentsCents - simulationDeltaCents;

    if (redMonthIndex === null && endCents < 0) {
      redMonthIndex = index;
    }

    months.push({
      index,
      monthKey,
      startCents,
      earningsCents,
      plannedSpendCents,
      installmentsCents,
      simulationDeltaCents,
      endCents,
      isRed: false,
    });

    previousEnd = endCents;
  }

  if (redMonthIndex !== null) {
    months[redMonthIndex].isRed = true;
  }

  return { months, redMonthIndex };
}

/**
 * Simulates the projected cash balance month by month and compares it with the
 * baseline run (deltas, shock, and overrides neutralized).
 */
export function simulateRunway(input: ProjectionInput): ProjectionResult {
  const horizonMonths =
    input.horizonMonths === undefined ? DEFAULT_PROJECTION_HORIZON_MONTHS : input.horizonMonths;
  validateInput(input, horizonMonths);

  const scenario = simulateMonths(input, horizonMonths, true);
  const baseline = simulateMonths(input, horizonMonths, false);

  const runwayMonths = scenario.redMonthIndex;
  const baselineRunwayMonths = baseline.redMonthIndex;
  const deltaMonthsVsBase =
    runwayMonths !== null && baselineRunwayMonths !== null
      ? runwayMonths - baselineRunwayMonths
      : null;

  return {
    startMonth: input.startMonth,
    horizonMonths,
    months: scenario.months,
    runwayMonths,
    redMonthIndex: scenario.redMonthIndex,
    redMonthKey:
      scenario.redMonthIndex !== null ? scenario.months[scenario.redMonthIndex].monthKey : null,
    baselineRunwayMonths,
    baselineRedMonthKey:
      baseline.redMonthIndex !== null ? baseline.months[baseline.redMonthIndex].monthKey : null,
    deltaMonthsVsBase,
  };
}
