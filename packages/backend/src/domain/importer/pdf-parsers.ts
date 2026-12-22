import { extractText, getDocumentProxy } from 'unpdf';
import {
  StatementParseError,
  type BankStatementAdapter,
  type ParsedStatementRow,
} from './types.js';
import {
  parseStatementAmountToCents,
  parseStatementDate,
} from './values.js';

export const UNRECOGNIZED_PDF_LAYOUT_MESSAGE =
  'Layout PDF não reconhecido; envie um exemplo anonimizado para adicionar o adaptador';

const MAX_PDF_PAGES = 200;
const MAX_PDF_IMAGE_SIZE = 16_777_216;

const PORTUGUESE_MONTHS: Record<string, number> = {
  jan: 1,
  fev: 2,
  mar: 3,
  abr: 4,
  mai: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  set: 9,
  out: 10,
  nov: 11,
  dez: 12,
};

function unrecognizedLayout(): StatementParseError {
  return new StatementParseError(UNRECOGNIZED_PDF_LAYOUT_MESSAGE, 'UNRECOGNIZED_LAYOUT');
}

function normalizedWords(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isCreditDescription(description: string): boolean {
  const normalized = normalizedWords(description);
  return (
    /\b(pagamento|estorno|credito|devolucao|reembolso|chargeback)\b/.test(normalized) ||
    /\bdebito automatico da fatura\b/.test(normalized)
  );
}

function normalizeSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function joinWrappedDescription(current: string, next: string): string {
  if (current.endsWith('-') || current.endsWith('/')) return `${current}${next}`;
  return `${current} ${next}`;
}

async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer), {
      maxImageSize: MAX_PDF_IMAGE_SIZE,
    });
    try {
      if (pdf.numPages > MAX_PDF_PAGES) {
        throw new StatementParseError(`PDF excede o limite de ${MAX_PDF_PAGES} páginas`);
      }
      const pages = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
      const result = await extractText(pdf, { pages });
      return Array.isArray(result.text) ? result.text : [result.text];
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof StatementParseError) throw error;
    throw new StatementParseError(
      `Não foi possível ler o PDF: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function signFromNubankSubtotal(line: string): -1 | 1 | null {
  if (/\bTotal de saídas\s*-/i.test(line)) return -1;
  if (/\bTotal de entradas\s*\+/i.test(line)) return 1;
  return null;
}

function nubankPageMovementSlice(page: string): string[] | null {
  const lines = page
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let start = lines.findIndex((line) => /^Movimenta[çc][õo]es$/i.test(line));
  if (start >= 0) {
    start += 1;
  } else {
    // Continuation pages repeat the account header, ending with this line.
    start = lines.findIndex((line) => line.includes('VALORES EM R$')) + 1;
    if (start <= 0) return null;
  }

  let end = lines.length;
  for (let index = start; index < lines.length; index += 1) {
    if (
      /^(Tem alguma dúvida\?|O saldo líquido corresponde|Extrato gerado dia|Este extrato)/i.test(
        lines[index]
      )
    ) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end);
}

/**
 * Nubank account-statement PDF parser. Its text extraction groups transactions
 * beneath a day heading and prints the sign as an entradas/saídas subtotal.
 */
export function parseNubankPdfPages(pages: readonly string[]): ParsedStatementRow[] {
  const rows: ParsedStatementRow[] = [];
  let currentDate: string | null = null;
  let currentSign: -1 | 1 | null = null;
  let pending: string | null = null;
  let recognized = false;

  const finalizePending = () => {
    if (pending == null) return;
    const amountMatch = /^(.*?)\s*([+-]?\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2})\s*$/.exec(
      pending
    );
    if (!amountMatch || !amountMatch[1].trim()) {
      throw new StatementParseError('Transação do extrato Nubank sem valor reconhecido');
    }
    if (!currentDate || currentSign == null) {
      throw new StatementParseError('Transação do extrato Nubank sem data ou natureza');
    }

    const amount = Math.abs(
      parseStatementAmountToCents(
        amountMatch[2].replace(/R\$/i, '').replace(/\s/g, ''),
        'localized'
      )
    );
    rows.push({
      occurredDateISO: currentDate,
      description: normalizeSpaces(amountMatch[1]),
      amountCents: currentSign * amount,
      externalId: null,
    });
    pending = null;
  };

  for (const page of pages) {
    const content = nubankPageMovementSlice(page);
    if (!content) continue;
    recognized = true;

    for (const line of content) {
      const dayHeading = /^(\d{2})\s+([A-Za-z]{3})\s+(\d{4})\b(.*)$/.exec(line);
      if (dayHeading) {
        if (pending != null) finalizePending();
        const month = PORTUGUESE_MONTHS[normalizedWords(dayHeading[2]).slice(0, 3)];
        if (!month) throw new StatementParseError(`Mês inválido no extrato Nubank: ${dayHeading[2]}`);
        currentDate = parseStatementDate(
          `${dayHeading[3]}-${String(month).padStart(2, '0')}-${dayHeading[1]}`
        );
        currentSign = signFromNubankSubtotal(dayHeading[4]);
        continue;
      }

      if (/^Total de (saídas|entradas)\b/i.test(line)) {
        if (pending != null) finalizePending();
        currentSign = signFromNubankSubtotal(line);
        continue;
      }

      pending = pending == null ? line : joinWrappedDescription(pending, line);
      if (
        /^(.*?)\s*[+-]?\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*$/.test(pending)
      ) {
        finalizePending();
      }
    }
  }

  if (pending != null) finalizePending();
  if (!recognized || rows.length === 0) throw unrecognizedLayout();
  return rows;
}

/**
 * Mercado Pago account statement. Rows may wrap over two or three lines; the
 * operation ID, signed amount, and balance are always on the final line.
 */
export function parseMercadoPagoStatementPages(
  pages: readonly string[]
): ParsedStatementRow[] {
  const rows: ParsedStatementRow[] = [];
  let pending: string | null = null;
  let recognized = false;

  for (const page of pages) {
    if (page.includes('EXTRATO DE CONTA') && page.includes('DETALHE DOS MOVIMENTOS')) {
      recognized = true;
    }

    for (const rawLine of page.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      if (/^\d{2}-\d{2}-\d{4}\s+/.test(line)) {
        if (pending != null) {
          throw new StatementParseError('Movimento do Mercado Pago sem valor antes do próximo lançamento');
        }
        pending = line;
      } else if (pending != null) {
        pending = normalizeSpaces(`${pending} ${line}`);
      } else {
        continue;
      }

      const tail =
        /^(.*?)\s+(\d+)\s+R\$\s*(-?\s*\d{1,3}(?:\.\d{3})*,\d{2})\s+R\$\s*(-?\s*\d{1,3}(?:\.\d{3})*,\d{2})\s*$/.exec(
          pending
        );
      if (!tail) continue;

      const dateMatch = /^(\d{2}-\d{2}-\d{4})\s+/.exec(pending);
      if (!dateMatch) throw new StatementParseError('Movimento do Mercado Pago sem data');
      rows.push({
        occurredDateISO: parseStatementDate(dateMatch[1]),
        description: normalizeSpaces(tail[1].slice(dateMatch[0].length)),
        amountCents: parseStatementAmountToCents(tail[3].replace(/\s/g, ''), 'localized'),
        externalId: tail[2],
      });
      pending = null;
    }
  }

  if (pending != null) {
    throw new StatementParseError('Movimento do Mercado Pago sem valor reconhecido');
  }
  if (!recognized || rows.length === 0) throw unrecognizedLayout();
  return rows;
}

function extractFullDate(text: string, pattern: RegExp): { day: number; month: number; year: number } | null {
  const match = pattern.exec(text);
  if (!match) return null;
  return {
    day: Number(match[1]),
    month: Number(match[2]),
    year: Number(match[3]),
  };
}

function dateInInvoiceYear(day: number, month: number, dueMonth: number, dueYear: number): string {
  const year = month > dueMonth ? dueYear - 1 : dueYear;
  return parseStatementDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
}

/**
 * Mercado Pago credit-card invoice. Displayed purchases are charges (negative
 * in the ledger); payments, refunds, and credits increase the card balance.
 */
export function parseMercadoPagoInvoicePages(
  pages: readonly string[]
): ParsedStatementRow[] {
  const text = pages.join('\n');
  if (!text.includes('Movimentações na fatura') && !text.includes('Detalhes de consumo')) {
    throw unrecognizedLayout();
  }

  const dueDate = extractFullDate(
    text,
    /(?:Vence em|Vencimento:?)\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i
  );
  if (!dueDate) throw unrecognizedLayout();

  const rows: ParsedStatementRow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match =
      /^(\d{2})\/(\d{2})\s+(.+?)\s+R\$\s*([+-]?\s*\d{1,3}(?:\.\d{3})*,\d{2})\s*$/.exec(
        line
      );
    if (!match) continue;

    const description = normalizeSpaces(match[3]);
    const month = Number(match[2]);
    const day = Number(match[1]);
    const absoluteCents = Math.abs(
      parseStatementAmountToCents(match[4].replace(/\s/g, ''), 'localized')
    );
    const rawSign = match[4].trim()[0];
    const isCredit =
      isCreditDescription(description) || rawSign === '-' || rawSign === '+';

    rows.push({
      occurredDateISO: dateInInvoiceYear(day, month, dueDate.month, dueDate.year),
      description,
      amountCents: isCredit ? absoluteCents : -absoluteCents,
      externalId: null,
    });
  }

  if (rows.length === 0) throw unrecognizedLayout();
  return rows;
}

/**
 * Sicredi credit-card invoice. Dates omit the year; it is inferred from the
 * full due date, treating months later than the due month as the prior year.
 */
export function parseSicrediInvoicePages(pages: readonly string[]): ParsedStatementRow[] {
  const text = pages.join('\n');
  const dueDate = extractFullDate(
    text,
    /\bVencimento\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i
  );
  if (!dueDate) throw unrecognizedLayout();

  const rows: ParsedStatementRow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match =
      /^(\d{2})\/([A-Za-z]{3})\s+\d{2}:\d{2}\s+(.+?)\s+(-?)R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})\s*$/.exec(
        line
      );
    if (!match) continue;

    const month = PORTUGUESE_MONTHS[normalizedWords(match[2]).slice(0, 3)];
    if (!month) throw new StatementParseError(`Mês inválido na fatura Sicredi: ${match[2]}`);
    const description = normalizeSpaces(match[3]);
    const absoluteCents = parseStatementAmountToCents(match[5], 'localized');
    const isCredit = isCreditDescription(description) || match[4] === '-';

    rows.push({
      occurredDateISO: dateInInvoiceYear(Number(match[1]), month, dueDate.month, dueDate.year),
      description,
      amountCents: isCredit ? absoluteCents : -absoluteCents,
      externalId: null,
    });
  }

  if (rows.length === 0) throw unrecognizedLayout();
  return rows;
}

/**
 * Sicredi account statement. Transaction dates start a line; wrapped
 * descriptions continue until the signed R$ amount at the line ending.
 */
export function parseSicrediStatementPages(pages: readonly string[]): ParsedStatementRow[] {
  const lines = pages
    .flatMap((page) => page.split(/\r?\n/))
    .map((line) => line.trim())
    .filter(Boolean);
  const headerIndex = lines.findIndex((line) => /^Data\s+Descri[çc][ãa]o\s+Valor$/i.test(line));
  if (headerIndex < 0) throw unrecognizedLayout();

  const rows: ParsedStatementRow[] = [];
  let pending: string | null = null;
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\d{2}\/\d{2}\/\d{4}\s+/.test(line)) {
      if (pending != null) {
        throw new StatementParseError('Lançamento Sicredi sem valor antes do próximo movimento');
      }
      pending = line;
    } else if (pending != null) {
      pending = normalizeSpaces(`${pending} ${line}`);
    } else {
      continue;
    }

    const match =
      /^(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+([+-])\s*R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})$/.exec(
        pending
      );
    if (!match) continue;

    const absoluteCents = parseStatementAmountToCents(match[4], 'localized');
    rows.push({
      occurredDateISO: parseStatementDate(match[1]),
      description: normalizeSpaces(match[2]),
      amountCents: match[3] === '-' ? -absoluteCents : absoluteCents,
      externalId: null,
    });
    pending = null;
  }

  if (pending != null) throw new StatementParseError('Lançamento Sicredi sem valor reconhecido');
  if (rows.length === 0) throw unrecognizedLayout();
  return rows;
}

export class NubankPdfAdapter implements BankStatementAdapter {
  readonly id = 'nubank-pdf' as const;
  readonly bank = 'Nubank';
  readonly extensions = ['.pdf'] as const;

  async parseStatement(buffer: Buffer, _filename: string): Promise<ParsedStatementRow[]> {
    const pages = await extractPdfPages(buffer);
    const text = pages.join('\n');
    if (!text.includes('Movimentações') || !text.includes('VALORES EM R$')) {
      throw unrecognizedLayout();
    }
    return parseNubankPdfPages(pages);
  }
}

export class MercadoPagoPdfAdapter implements BankStatementAdapter {
  readonly id = 'mercado-pago-pdf' as const;
  readonly bank = 'Mercado Pago';
  readonly extensions = ['.pdf'] as const;

  async parseStatement(buffer: Buffer, _filename: string): Promise<ParsedStatementRow[]> {
    const pages = await extractPdfPages(buffer);
    const text = pages.join('\n');
    if (text.includes('EXTRATO DE CONTA') && text.includes('DETALHE DOS MOVIMENTOS')) {
      return parseMercadoPagoStatementPages(pages);
    }
    if (text.includes('Movimentações na fatura') || text.includes('Detalhes de consumo')) {
      return parseMercadoPagoInvoicePages(pages);
    }
    throw unrecognizedLayout();
  }
}

export class SicrediPdfAdapter implements BankStatementAdapter {
  readonly id = 'sicredi-pdf' as const;
  readonly bank = 'Sicredi';
  readonly extensions = ['.pdf'] as const;

  async parseStatement(buffer: Buffer, _filename: string): Promise<ParsedStatementRow[]> {
    const pages = await extractPdfPages(buffer);
    const text = pages.join('\n');
    if (text.includes('Extrato de conta corrente')) return parseSicrediStatementPages(pages);
    if (/\bTransa[çc][õo]es\b/i.test(text) && /\bVencimento\b/i.test(text)) {
      return parseSicrediInvoicePages(pages);
    }
    throw unrecognizedLayout();
  }
}
