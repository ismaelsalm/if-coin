import { createHash } from 'node:crypto';
import { normalizeMerchant } from '../categorizer.js';
import { assertSafeCents } from '../finance.js';

/**
 * Deterministic, account-scoped SHA-256 fingerprint for imported rows.
 * Normalizing the description here makes the fingerprint stable regardless
 * of whether a caller passes raw or already-normalized text.
 */
export function computeImportHash(
  accountId: string,
  occurredDateISO: string,
  amountCents: number,
  normalizedDesc: string,
  externalId?: string | null
): string {
  if (!accountId.trim()) throw new RangeError('accountId is required for import hashing');
  assertSafeCents(amountCents, 'amountCents');

  const canonical = JSON.stringify([
    accountId.trim(),
    occurredDateISO.trim(),
    amountCents,
    normalizeMerchant(normalizedDesc),
    externalId?.trim() || null,
  ]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
