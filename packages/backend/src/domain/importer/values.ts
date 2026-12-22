import { StatementParseError } from './types.js';

export interface RawExcelNumber {
  readonly __excelNumber: string;
}

function rangesOverlap(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

function toIsoDate(year: number, month: number, day: number): string {
  const verified = new Date(Date.UTC(year, month - 1, day));
  if (
    verified.getUTCFullYear() !== year ||
    verified.getUTCMonth() !== month - 1 ||
    verified.getUTCDate() !== day
  ) {
    throw new StatementParseError(`Invalid statement date: ${day}/${month}/${year}`);
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Converts common statement date representations to a timezone-free ISO date.
 */
export function parseStatementDate(value: string | Date | RawExcelNumber): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new StatementParseError('Invalid statement date');
    return toIsoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }

  if (typeof value === 'object' && value !== null && '__excelNumber' in value) {
    const serial = Number(value.__excelNumber);
    if (!Number.isFinite(serial) || serial < 1) {
      throw new StatementParseError(`Invalid Excel date serial: ${value.__excelNumber}`);
    }
    // Excel's date epoch is 1899-12-30 after accounting for its fictitious 1900-02-29.
    const wholeDays = Math.trunc(serial);
    const date = new Date(Date.UTC(1899, 11, 30) + wholeDays * 86_400_000);
    return toIsoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  if (typeof value !== 'string') throw new StatementParseError('Invalid statement date');

  const text = value.trim();
  const brazilian = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?:\s+.*)?$/.exec(text);
  if (brazilian) {
    const rawYear = Number(brazilian[3]);
    const year = brazilian[3].length === 2 ? 2000 + rawYear : rawYear;
    return toIsoDate(year, Number(brazilian[2]), Number(brazilian[1]));
  }

  const dashed = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text);
  if (dashed) return toIsoDate(Number(dashed[3]), Number(dashed[2]), Number(dashed[1]));

  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(text);
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  throw new StatementParseError(`Unrecognized statement date format: "${value}"`);
}

function normalizeUnsignedNumber(raw: string): string {
  if (!/^\d[\d.,]*$/.test(raw)) {
    throw new StatementParseError(`Invalid monetary amount: "${raw}"`);
  }
  return raw;
}

function fractionToCents(fraction: string, raw: string): bigint {
  if (!/^\d*$/.test(fraction)) {
    throw new StatementParseError(`Invalid monetary amount: "${raw}"`);
  }
  if (fraction.length > 2 && !/^0+$/.test(fraction.slice(2))) {
    throw new StatementParseError(
      `Monetary amount has precision below one cent: "${raw}"`
    );
  }
  return BigInt(fraction.slice(0, 2).padEnd(2, '0'));
}

/**
 * Converts a decimal money string to signed integer cents using BigInt only.
 *
 * `numeric` accepts the canonical dot-decimal values used by OFX and Excel
 * numeric cells. `localized` also accepts Brazilian `1.234,56`, US `1,234.56`,
 * a currency prefix, and accounting parentheses.
 */
export function parseStatementAmountToCents(
  input: string,
  format: 'numeric' | 'localized' = 'localized'
): number {
  let text = input.trim().replace(/[\s\u00a0]/g, '');
  if (!text) throw new StatementParseError('Statement amount is empty');

  if (format === 'numeric') {
    const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
    if (!match) throw new StatementParseError(`Invalid monetary amount: "${input}"`);
    const absolute =
      BigInt(match[2]) * 100n + fractionToCents(match[3] ?? '', input);
    if (absolute > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new StatementParseError(`Monetary amount is too large: "${input}"`);
    }
    if (absolute === 0n) return 0;
    return match[1] === '-' ? -Number(absolute) : Number(absolute);
  }

  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  text = text.replace(/^R\$/i, '');
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  const suffix = text.at(-1)?.toUpperCase();
  if ((suffix === 'D' || suffix === 'C') && /\d/.test(text)) {
    if (suffix === 'D') negative = true;
    text = text.slice(0, -1);
  }
  text = normalizeUnsignedNumber(text);

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let decimalSeparator: '.' | ',' | null = null;

  if (lastDot >= 0 && lastComma >= 0) {
    decimalSeparator = lastDot > lastComma ? '.' : ',';
  } else if (lastComma >= 0) {
    const parts = text.split(',');
    const looksLikeThousands = parts.slice(1).every((part) => part.length === 3);
    if (parts.length === 2 && rangesOverlap(parts[1].length, 1, 2)) {
      decimalSeparator = ',';
    } else if (looksLikeThousands) {
      decimalSeparator = null;
    } else if (parts.length === 2 && /^0+$/.test(parts[1].slice(2))) {
      decimalSeparator = ',';
    } else if (parts.length === 2 && parts[1].length > 2) {
      throw new StatementParseError(`Monetary amount has precision below one cent: "${input}"`);
    } else {
      throw new StatementParseError(`Invalid monetary amount: "${input}"`);
    }
  } else if (lastDot >= 0) {
    const parts = text.split('.');
    const looksLikeThousands = parts.slice(1).every((part) => part.length === 3);
    if (parts.length === 2 && rangesOverlap(parts[1].length, 1, 2)) {
      decimalSeparator = '.';
    } else if (looksLikeThousands) {
      decimalSeparator = null;
    } else if (parts.length === 2 && /^0+$/.test(parts[1].slice(2))) {
      decimalSeparator = '.';
    } else if (parts.length === 2 && parts[1].length > 2) {
      throw new StatementParseError(`Monetary amount has precision below one cent: "${input}"`);
    } else {
      throw new StatementParseError(`Invalid monetary amount: "${input}"`);
    }
  }

  let wholePart: string;
  let fractionPart = '';
  if (decimalSeparator) {
    const separatorIndex = text.lastIndexOf(decimalSeparator);
    const integerWithGrouping = text.slice(0, separatorIndex);
    fractionPart = text.slice(separatorIndex + 1);
    wholePart = integerWithGrouping.replace(/[.,]/g, '');
  } else {
    wholePart = text.replace(/[.,]/g, '');
  }

  if (!/^\d+$/.test(wholePart)) {
    throw new StatementParseError(`Invalid monetary amount: "${input}"`);
  }
  const absolute = BigInt(wholePart) * 100n + fractionToCents(fractionPart, input);
  if (absolute > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new StatementParseError(`Monetary amount is too large: "${input}"`);
  }
  if (absolute === 0n) return 0;
  return negative ? -Number(absolute) : Number(absolute);
}
