import { OfxAdapter } from './ofx-parser.js';
import {
  MercadoPagoPdfAdapter,
  NubankPdfAdapter,
  SicrediPdfAdapter,
} from './pdf-parsers.js';
import {
  StatementParseError,
  type BankStatementAdapter,
  type ParsedStatementRow,
} from './types.js';
import { NubankXlsxAdapter } from './xlsx-parser.js';

const ofxAdapter = new OfxAdapter();
const spreadsheetAdapter = new NubankXlsxAdapter();
const pdfAdapters: readonly BankStatementAdapter[] = [
  new NubankPdfAdapter(),
  new MercadoPagoPdfAdapter(),
  new SicrediPdfAdapter(),
];

export interface ParsedStatementFile {
  adapter: BankStatementAdapter;
  rows: ParsedStatementRow[];
}

function normalizedHint(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function pdfAdapterOrder(filename: string, bankHint?: string | null): BankStatementAdapter[] {
  const hint = normalizedHint(`${bankHint ?? ''} ${filename}`);
  let preferredId: BankStatementAdapter['id'] | null = null;
  if (hint.includes('sicredi')) preferredId = 'sicredi-pdf';
  else if (hint.includes('mercado') || /\bmp\b/.test(hint)) preferredId = 'mercado-pago-pdf';
  else if (hint.includes('nubank') || /(?:^|[\s_-])nu(?:[\s_.-]|$)/.test(hint)) {
    preferredId = 'nubank-pdf';
  }

  if (!preferredId) return [...pdfAdapters];
  return [...pdfAdapters].sort((left, right) => {
    if (left.id === preferredId) return -1;
    if (right.id === preferredId) return 1;
    return 0;
  });
}

/**
 * Selects an adapter by extension (and bank hint/filename for PDFs), then
 * returns normalized rows. PDF auto-detection tries each bank layout without
 * committing to a guess: only a layout that fully parses is accepted.
 */
export async function parseStatementFile(
  buffer: Buffer,
  filename: string,
  bankHint?: string | null
): Promise<ParsedStatementFile> {
  const lowerName = filename.toLowerCase();
  const extension = lowerName.includes('.') ? lowerName.slice(lowerName.lastIndexOf('.')) : '';

  if (extension === '.ofx') {
    return { adapter: ofxAdapter, rows: await ofxAdapter.parseStatement(buffer, filename) };
  }
  if (extension === '.xlsx' || extension === '.csv') {
    return {
      adapter: spreadsheetAdapter,
      rows: await spreadsheetAdapter.parseStatement(buffer, filename),
    };
  }
  if (extension === '.pdf') {
    for (const adapter of pdfAdapterOrder(filename, bankHint)) {
      try {
        return { adapter, rows: await adapter.parseStatement(buffer, filename) };
      } catch (error) {
        if (error instanceof StatementParseError && error.code === 'UNRECOGNIZED_LAYOUT') {
          continue;
        }
        throw error;
      }
    }
    throw new StatementParseError(
      'Layout PDF não reconhecido; envie um exemplo anonimizado para adicionar o adaptador',
      'UNRECOGNIZED_LAYOUT'
    );
  }

  throw new StatementParseError(
    'Formato de arquivo não suportado; envie .ofx, .xlsx, .csv ou .pdf',
    'INVALID_STATEMENT'
  );
}
