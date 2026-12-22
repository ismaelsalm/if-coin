import type { CategoryKind } from '../db/schema.js';
import { splitInstallmentsCents } from './installments.js';

export interface CliAccount {
  id: string;
  name: string;
  institution?: string | null;
}

export interface CliCategory {
  id: string;
  name: string;
  kind?: CategoryKind | null;
}

export type CliCommandKind = 'SINGLE' | 'INSTALLMENT' | 'TRANSFER';
export type CliDirection = 'EXPENSE' | 'INCOME' | 'TRANSFER';

export interface ParsedCliCommand {
  kind: CliCommandKind;
  type: CliDirection;
  description: string;
  /** Signed cents for a single entry, positive cents for a transfer, null for installments. */
  amountCents: number | null;
  installmentCount: number;
  /** Signed cents of the first installment, or null outside installment commands. */
  perInstallmentCents: number | null;
  /** Signed total for installment commands. */
  totalCents: number | null;
  /** Exact signed schedule, including any rounding remainder on early installments. */
  installmentAmountsCents: number[] | null;
  accountId: string | null;
  accountName: string | null;
  accountAlias: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryAlias: string | null;
  fromAccountId: string | null;
  fromAccountName: string | null;
  fromAccountAlias: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  toAccountAlias: string | null;
}

export class CliParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliParseError';
  }
}

function normalizeAlias(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreAlias(query: string, candidate: string, baseScore: number): number {
  const normalized = normalizeAlias(candidate);
  if (!normalized || !query) return -1;
  if (normalized === query) return baseScore;

  const words = normalized.split(' ');
  if (words.includes(query)) return baseScore - 25;
  if (words.some((word) => word.startsWith(query))) return baseScore - 50;
  if (normalized.includes(query)) return baseScore - 100;
  return -1;
}

interface AliasedItem {
  item: CliAccount | CliCategory;
  score: number;
}

function assertUniqueMatch(
  alias: string,
  matches: AliasedItem[],
  label: 'account' | 'category'
): CliAccount | CliCategory {
  const sigil = label === 'account' ? '@' : '#';
  if (matches.length === 0) {
    throw new CliParseError(`No ${label} matches "${sigil}${alias}"`);
  }

  const bestScore = Math.max(...matches.map((match) => match.score));
  const best = matches.filter((match) => match.score === bestScore).map((match) => match.item);
  if (best.length > 1) {
    const names = best.map((item) => item.name).join(', ');
    throw new CliParseError(
      `Ambiguous ${label} alias "${sigil}${alias}": ${names}. Use a more specific alias.`
    );
  }
  return best[0];
}

function resolveAccount(alias: string, accounts: readonly CliAccount[]): CliAccount {
  const query = normalizeAlias(alias);
  if (!query) throw new CliParseError('Account alias cannot be empty');

  const matches: AliasedItem[] = [];
  for (const account of accounts) {
    const score = Math.max(
      scoreAlias(query, account.id, 1100),
      scoreAlias(query, account.name, 1000),
      scoreAlias(query, account.institution ?? '', 900)
    );
    if (score >= 0) matches.push({ item: account, score });
  }
  return assertUniqueMatch(alias, matches, 'account') as CliAccount;
}

function resolveCategory(alias: string, categories: readonly CliCategory[]): CliCategory | null {
  const query = normalizeAlias(alias);
  if (!query) throw new CliParseError('Category alias cannot be empty');

  const matches: AliasedItem[] = [];
  for (const category of categories) {
    const score = Math.max(
      scoreAlias(query, category.id, 1100),
      scoreAlias(query, category.name, 1000)
    );
    if (score >= 0) matches.push({ item: category, score });
  }
  if (matches.length === 0) return null;
  return assertUniqueMatch(alias, matches, 'category') as CliCategory;
}

/**
 * Parses a human-entered currency amount into positive integer cents without
 * floating-point arithmetic. Accepts integers, Brazilian decimal commas,
 * thousands dots, or a plain dot with one or two decimal places.
 */
export function parseCliAmountToCents(raw: string): number {
  if (!/^\d[\d.,]*$/.test(raw)) {
    throw new CliParseError(`Invalid amount "${raw}"`);
  }

  let wholePart: string;
  let fractionPart = '';

  if (raw.includes(',')) {
    const parts = raw.split(',');
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1])) {
      throw new CliParseError(`Invalid amount "${raw}"`);
    }
    const integerPart = parts[0];
    if (integerPart.includes('.')) {
      if (!/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(integerPart)) {
        throw new CliParseError(`Invalid amount "${raw}"`);
      }
      wholePart = integerPart.replaceAll('.', '');
    } else {
      if (!/^\d+$/.test(integerPart)) {
        throw new CliParseError(`Invalid amount "${raw}"`);
      }
      wholePart = integerPart;
    }
    fractionPart = parts[1];
  } else if (raw.includes('.')) {
    const parts = raw.split('.');
    const isDecimal = parts.length === 2 && /^\d{1,2}$/.test(parts[1]);
    const isGroupedInteger =
      /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(raw) &&
      parts.slice(1).every((part) => part.length === 3);

    if (isDecimal) {
      wholePart = parts[0];
      fractionPart = parts[1];
    } else if (isGroupedInteger) {
      wholePart = raw.replaceAll('.', '');
    } else {
      throw new CliParseError(`Invalid amount "${raw}"`);
    }
  } else {
    wholePart = raw;
  }

  if (!/^\d+$/.test(wholePart)) {
    throw new CliParseError(`Invalid amount "${raw}"`);
  }

  const cents = BigInt(wholePart) * 100n + BigInt(fractionPart.padEnd(2, '0') || '0');
  if (cents <= 0n) {
    throw new CliParseError('Amount must be greater than zero');
  }
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new CliParseError('Amount is too large');
  }
  return Number(cents);
}

function parseInstallmentCount(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new CliParseError(`Invalid installment count "${raw}"`);
  }
  const count = Number(raw);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new CliParseError(`Invalid installment count "${raw}"`);
  }
  return count;
}

function emptyAccountFields() {
  return {
    accountId: null,
    accountName: null,
    accountAlias: null,
  };
}

function emptyCategoryFields() {
  return {
    categoryId: null,
    categoryName: null,
    categoryAlias: null,
  };
}

function emptyTransferFields() {
  return {
    fromAccountId: null,
    fromAccountName: null,
    fromAccountAlias: null,
    toAccountId: null,
    toAccountName: null,
    toAccountAlias: null,
  };
}

/**
 * Parses a quick-entry command such as:
 *   100x3 Cooper @cartao #supermercado
 *   300/3 Cooper @cartao
 *   +5500 Salário @nubank #renda
 *   500 @corrente -> @xp
 *
 * Expenses are negative by default; a leading "+" marks income. Account and
 * category aliases are matched accent-insensitively by id, name, or
 * institution. Ambiguous aliases throw instead of choosing an account.
 */
export function parseCliCommand(
  input: string,
  accounts: readonly CliAccount[],
  categories: readonly CliCategory[]
): ParsedCliCommand {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new CliParseError('Quick-entry command cannot be empty');
  }

  const prepared = input.trim().replaceAll('→', ' -> ').replaceAll('->', ' -> ');
  const tokens = prepared.split(/\s+/).filter(Boolean);
  const amountToken = tokens.shift();
  if (!amountToken) throw new CliParseError('Quick-entry command cannot be empty');

  const expression = /^([+-])?(\d[\d.,]*?)(?:[xX×](\d+)|\/(\d+))?$/.exec(amountToken);
  if (!expression) {
    throw new CliParseError(
      `Invalid amount expression "${amountToken}". Try 100x3, 300/3, or +5500.`
    );
  }

  const sign = expression[1] ?? '';
  const rawAmount = expression[2];
  const perInstallmentCountRaw = expression[3];
  const totalCountRaw = expression[4];
  const explicitCountRaw = perInstallmentCountRaw ?? totalCountRaw;
  const installmentCount = explicitCountRaw ? parseInstallmentCount(explicitCountRaw) : 1;
  const amountValueCents = parseCliAmountToCents(rawAmount);

  const parsedTags: {
    kind: 'account' | 'category';
    alias: string;
    sigil: string;
    index: number;
  }[] = [];
  const descriptionWords: string[] = [];
  let arrowIndex = -1;

  for (const [index, token] of tokens.entries()) {
    if (token === '->') {
      if (arrowIndex >= 0) throw new CliParseError('A command can contain only one transfer arrow');
      arrowIndex = index;
    } else if (token.startsWith('@')) {
      const alias = token.slice(1);
      if (!alias) throw new CliParseError('Account alias cannot be empty');
      parsedTags.push({ kind: 'account', alias, sigil: '@', index });
    } else if (token.startsWith('#')) {
      const alias = token.slice(1);
      if (!alias) throw new CliParseError('Category alias cannot be empty');
      parsedTags.push({ kind: 'category', alias, sigil: '#', index });
    } else {
      descriptionWords.push(token);
    }
  }

  const accountTags = parsedTags.filter((tag) => tag.kind === 'account');
  const categoryTags = parsedTags.filter((tag) => tag.kind === 'category');

  if (arrowIndex >= 0) {
    if (sign || explicitCountRaw) {
      throw new CliParseError('Transfers accept a plain amount only');
    }
    if (categoryTags.length > 0) {
      throw new CliParseError('Transfers do not accept category tags');
    }

    const sourceTag = accountTags.find((tag) => tag.index < arrowIndex);
    const destinationTag = accountTags.find((tag) => tag.index > arrowIndex);
    if (!sourceTag || !destinationTag || accountTags.length !== 2) {
      throw new CliParseError('Transfers require one source and one destination account');
    }

    const from = resolveAccount(sourceTag.alias, accounts);
    const to = resolveAccount(destinationTag.alias, accounts);
    if (from.id === to.id) {
      throw new CliParseError('Transfer source and destination accounts must be different');
    }

    return {
      kind: 'TRANSFER',
      type: 'TRANSFER',
      description: descriptionWords.join(' ') || 'Transferência entre contas',
      amountCents: amountValueCents,
      installmentCount: 1,
      perInstallmentCents: null,
      totalCents: null,
      installmentAmountsCents: null,
      ...emptyAccountFields(),
      ...emptyCategoryFields(),
      fromAccountId: from.id,
      fromAccountName: from.name,
      fromAccountAlias: sourceTag.alias,
      toAccountId: to.id,
      toAccountName: to.name,
      toAccountAlias: destinationTag.alias,
    };
  }

  if (accountTags.length !== 1) {
    throw new CliParseError(
      accountTags.length === 0
        ? 'An account alias is required (for example @cartao)'
        : 'Use only one account alias per entry'
    );
  }
  if (categoryTags.length > 1) {
    throw new CliParseError('Use only one category tag per entry');
  }
  if (descriptionWords.length === 0) {
    throw new CliParseError('A description is required');
  }

  const account = resolveAccount(accountTags[0].alias, accounts);
  const category = categoryTags[0] ? resolveCategory(categoryTags[0].alias, categories) : null;
  const signMultiplier = sign === '+' ? 1 : -1;
  const type: CliDirection = sign === '+' ? 'INCOME' : 'EXPENSE';
  const description = descriptionWords.join(' ');

  if (installmentCount === 1) {
    return {
      kind: 'SINGLE',
      type,
      description,
      amountCents: signMultiplier * amountValueCents,
      installmentCount: 1,
      perInstallmentCents: null,
      totalCents: null,
      installmentAmountsCents: null,
      accountId: account.id,
      accountName: account.name,
      accountAlias: accountTags[0].alias,
      categoryId: category?.id ?? null,
      categoryName: category?.name ?? null,
      categoryAlias: categoryTags[0]?.alias ?? null,
      ...emptyTransferFields(),
    };
  }

  let totalCents: number;
  let installmentAmountsCents: number[];

  if (perInstallmentCountRaw) {
    const perInstallment = signMultiplier * amountValueCents;
    totalCents = perInstallment * installmentCount;
    if (!Number.isSafeInteger(totalCents)) {
      throw new CliParseError('Installment total is too large');
    }
    installmentAmountsCents = Array.from({ length: installmentCount }, () => perInstallment);
  } else {
    totalCents = signMultiplier * amountValueCents;
    installmentAmountsCents = splitInstallmentsCents(totalCents, installmentCount);
  }

  return {
    kind: 'INSTALLMENT',
    type,
    description,
    amountCents: null,
    installmentCount,
    perInstallmentCents: installmentAmountsCents[0],
    totalCents,
    installmentAmountsCents,
    accountId: account.id,
    accountName: account.name,
    accountAlias: accountTags[0].alias,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    categoryAlias: categoryTags[0]?.alias ?? null,
    ...emptyTransferFields(),
  };
}
