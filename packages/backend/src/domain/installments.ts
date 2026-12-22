import { assertSafeCents, clampCycleDay } from './finance.js';

export type CalendarDateInput = Date | string;

interface CalendarDateParts {
  year: number;
  monthIndex: number;
  day: number;
}

function assertInstallmentCount(count: number): void {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new RangeError(`Installment count must be a positive integer (received ${count})`);
  }
}

/**
 * Splits an integer-cent total into `count` installments.
 * Any remainder goes to the earliest installments, and the parts always sum exactly to the total.
 * Negative totals keep their sign on every installment.
 */
export function splitInstallmentsCents(totalCents: number, count: number): number[] {
  assertSafeCents(totalCents, 'totalCents');
  assertInstallmentCount(count);

  const sign = totalCents < 0 ? -1 : 1;
  const absoluteTotal = Math.abs(totalCents);
  const base = Math.floor(absoluteTotal / count);
  const remainder = absoluteTotal - base * count;

  return Array.from({ length: count }, (_, index) => {
    const cents = base + (index < remainder ? 1 : 0);
    return cents === 0 ? 0 : sign * cents;
  });
}

function parseCalendarDate(input: CalendarDateInput): CalendarDateParts {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) {
      throw new RangeError('Purchase date is invalid');
    }
    return {
      year: input.getUTCFullYear(),
      monthIndex: input.getUTCMonth(),
      day: input.getUTCDate(),
    };
  }

  if (typeof input !== 'string') {
    throw new TypeError('Purchase date must be a Date or an ISO date string');
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(input.trim());
  if (!match) {
    throw new RangeError(`Purchase date must use YYYY-MM-DD format (received "${input}")`);
  }

  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const verified = new Date(Date.UTC(year, monthIndex, day));

  if (
    verified.getUTCFullYear() !== year ||
    verified.getUTCMonth() !== monthIndex ||
    verified.getUTCDate() !== day
  ) {
    throw new RangeError(`Purchase date is not a real calendar date (received "${input}")`);
  }

  return { year, monthIndex, day };
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const month = String(monthIndex + 1).padStart(2, '0');
  const date = String(day).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${month}-${date}`;
}

function advanceMonth(year: number, monthIndex: number): [number, number] {
  return monthIndex === 11 ? [year + 1, 0] : [year, monthIndex + 1];
}

/**
 * Generates one YYYY-MM-DD charge date per installment.
 *
 * With a credit-card closing day, dates are aligned to that cycle day and a
 * purchase made after closing starts in the following month. Without a
 * closing day, dates start on the purchase day and fall on the same day in
 * subsequent months, clamped to the end of shorter months.
 */
export function computeInstallmentDates(
  purchaseDate: CalendarDateInput,
  count: number,
  closingDay?: number | null
): string[] {
  assertInstallmentCount(count);
  if (closingDay != null && (!Number.isInteger(closingDay) || closingDay < 1 || closingDay > 31)) {
    throw new RangeError(`Closing day must be an integer between 1 and 31 (received ${closingDay})`);
  }

  const purchase = parseCalendarDate(purchaseDate);
  let year = purchase.year;
  let monthIndex = purchase.monthIndex;
  let cycleDay = purchase.day;

  if (closingDay != null) {
    cycleDay = closingDay;
    if (purchase.day > closingDay) {
      [year, monthIndex] = advanceMonth(year, monthIndex);
    }
  }

  const dates: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const day = clampCycleDay(cycleDay, year, monthIndex);
    dates.push(toIsoDate(year, monthIndex, day));
    [year, monthIndex] = advanceMonth(year, monthIndex);
  }
  return dates;
}
