import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Formats integer cents into localized currency string (e.g. R$ 1.500,00 or -R$ 79,50).
 */
export function formatCents(cents: number, currency = 'BRL'): string {
  const value = cents / 100;
  const formatted = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(value));
  return cents < 0 ? `-${formatted}` : formatted;
}

/**
 * Parses a human-entered currency string (e.g. "1.420,50", "1420.50", "-79,50") into integer cents.
 */
export function parseCentsInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/R\$\s?/gi, '');
  if (!trimmed) return null;

  const isNegative = trimmed.startsWith('-');
  let clean = trimmed.replace(/[^0-9.,]/g, '');
  if (!clean) return null;

  const hasComma = clean.includes(',');
  const hasDot = clean.includes('.');

  if (hasComma && hasDot) {
    // Assume pt-BR style 1.420,50 if comma appears after dot
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (hasComma) {
    clean = clean.replace(',', '.');
  }

  const parsed = Number(clean);
  if (!Number.isFinite(parsed)) return null;
  const cents = Math.round(parsed * 100);
  return isNegative ? -cents : cents;
}

export function centsToInputString(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
