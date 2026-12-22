import {
  StatementParseError,
  type BankStatementAdapter,
  type ParsedStatementRow,
} from './types.js';
import {
  parseStatementAmountToCents,
  parseStatementDate,
} from './values.js';

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    }
    if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return XML_ENTITIES[code.toLowerCase()] ?? entity;
  });
}

function readOfxTag(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>\\s*([^<]*)`, 'i').exec(block);
  if (!match) return null;
  return decodeXmlEntities(match[1]).replace(/\s+/g, ' ').trim();
}

function extractTransactionBlocks(text: string): string[] {
  const closed = [
    ...text.matchAll(/<STMTTRN\b[^>]*>([\s\S]*?)<\/STMTTRN>/gi),
  ].map((match) => match[1]);
  if (closed.length > 0) return closed;

  // Some SGML exports omit the closing aggregate tag. Fall back to the next
  // transaction or bank-list boundary without attempting a full OFX grammar.
  const starts = [...text.matchAll(/<STMTTRN\b[^>]*>/gi)];
  return starts.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const nextStart = starts[index + 1]?.index ?? text.length;
    const listEnd = /<\/BANKTRANLIST>/i.exec(text.slice(start));
    const end = listEnd ? start + listEnd.index : nextStart;
    return text.slice(start, Math.min(end, nextStart)).replace(/<\/STMTTRN>/i, '');
  });
}

function parseOfxDate(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(raw.trim());
  if (!match) {
    throw new StatementParseError(`Unrecognized OFX transaction date: "${raw}"`);
  }
  return parseStatementDate(`${match[1]}-${match[2]}-${match[3]}`);
}

/**
 * Pure OFX/SGML transaction reader. Leaf tags may be unclosed, as commonly
 * found in bank OFX v1 exports; XML-escaped descriptions are decoded.
 */
export function parseOfxStatement(input: Buffer | string): ParsedStatementRow[] {
  const text = (typeof input === 'string' ? input : input.toString('utf8')).replace(/^\uFEFF/, '');
  const blocks = extractTransactionBlocks(text);
  if (blocks.length === 0) {
    throw new StatementParseError('Nenhuma transação OFX encontrada no arquivo');
  }

  return blocks.map((block, index) => {
    const posted = readOfxTag(block, 'DTPOSTED');
    const amount = readOfxTag(block, 'TRNAMT');
    if (!posted || !amount) {
      throw new StatementParseError(
        `Transação OFX ${index + 1} sem DTPOSTED ou TRNAMT`
      );
    }

    const name = readOfxTag(block, 'NAME');
    const memo = readOfxTag(block, 'MEMO');
    const fitid = readOfxTag(block, 'FITID');
    const amountFormat = /[.,]/.test(amount) && amount.includes(',') ? 'localized' : 'numeric';

    return {
      occurredDateISO: parseOfxDate(posted),
      description: name || memo || 'Lançamento OFX',
      amountCents: parseStatementAmountToCents(amount, amountFormat),
      externalId: fitid || null,
    } satisfies ParsedStatementRow;
  });
}

export class OfxAdapter implements BankStatementAdapter {
  readonly id = 'ofx' as const;
  readonly bank = 'OFX';
  readonly extensions = ['.ofx'] as const;

  async parseStatement(buffer: Buffer, _filename: string): Promise<ParsedStatementRow[]> {
    return parseOfxStatement(buffer);
  }
}
