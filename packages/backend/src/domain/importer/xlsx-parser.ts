import { readSheet } from 'read-excel-file/node';
import {
  StatementParseError,
  type BankStatementAdapter,
  type ParsedStatementRow,
} from './types.js';
import {
  parseStatementAmountToCents,
  parseStatementDate,
  type RawExcelNumber,
} from './values.js';

type SpreadsheetCell = string | RawExcelNumber | Date | boolean | null;
type SpreadsheetRow = SpreadsheetCell[];

function isRawExcelNumber(value: unknown): value is RawExcelNumber {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__excelNumber' in value &&
    typeof value.__excelNumber === 'string'
  );
}

function cellText(value: SpreadsheetCell | undefined): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (isRawExcelNumber(value)) return value.__excelNumber;
  if (typeof value === 'boolean') return String(value);
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : '';
}

function normalizeHeader(value: SpreadsheetCell | undefined): string {
  return cellText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let quoted = false;
  let count = 0;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && character === delimiter) {
      count += 1;
    }
  }
  return count;
}

function detectCsvDelimiter(text: string): ';' | ',' | '\t' {
  const lines = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 30);
  const candidates = [';', ',', '\t'] as const;
  let best: ';' | ',' | '\t' = ',';
  let bestCount = -1;
  for (const candidate of candidates) {
    const count = lines.reduce((sum, line) => sum + countOutsideQuotes(line, candidate), 0);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function parseCsvText(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const finishRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      finishRow();
    } else {
      field += character;
    }
  }

  if (quoted) {
    throw new StatementParseError('CSV inválido: aspas não encerradas');
  }
  if (field.length > 0 || row.length > 0) finishRow();
  return rows;
}

interface ColumnIndexes {
  date: number;
  amount: number;
  identifier: number;
  description: number;
}

function findColumns(rows: SpreadsheetRow[]): { headerIndex: number; columns: ColumnIndexes } {
  const names = {
    date: ['data', 'date'],
    amount: ['valor', 'value', 'amount'],
    identifier: ['identificador', 'identifier', 'id'],
    description: ['descricao', 'description'],
  } as const;

  for (let index = 0; index < Math.min(rows.length, 50); index += 1) {
    const headers = rows[index].map(normalizeHeader);
    const find = (aliases: readonly string[]) => headers.findIndex((header) => aliases.includes(header));
    const columns: ColumnIndexes = {
      date: find(names.date),
      amount: find(names.amount),
      identifier: find(names.identifier),
      description: find(names.description),
    };
    if (Object.values(columns).every((column) => column >= 0)) {
      return { headerIndex: index, columns };
    }
  }
  throw new StatementParseError(
    'Layout da planilha não reconhecido: esperadas as colunas Data, Valor, Identificador e Descrição'
  );
}

function parseRows(rows: SpreadsheetRow[]): ParsedStatementRow[] {
  const { headerIndex, columns } = findColumns(rows);
  const parsed: ParsedStatementRow[] = [];

  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.every((cell) => cellText(cell).length === 0)) continue;

    const dateValue = row[columns.date];
    const amountValue = row[columns.amount];
    if (dateValue == null || amountValue == null || cellText(dateValue).length === 0) {
      throw new StatementParseError(`Linha ${index + 1}: data ou valor ausente`);
    }
    if (typeof dateValue === 'boolean') {
      throw new StatementParseError(`Linha ${index + 1}: data inválida`);
    }

    try {
      const amountCents = isRawExcelNumber(amountValue)
        ? parseStatementAmountToCents(amountValue.__excelNumber, 'numeric')
        : parseStatementAmountToCents(cellText(amountValue), 'localized');
      const identifier = cellText(row[columns.identifier]);

      parsed.push({
        occurredDateISO: parseStatementDate(dateValue),
        description: cellText(row[columns.description]) || 'Lançamento importado',
        amountCents,
        externalId: identifier || null,
      });
    } catch (error) {
      if (error instanceof StatementParseError) {
        throw new StatementParseError(`Linha ${index + 1}: ${error.message}`, error.code);
      }
      throw error;
    }
  }

  if (parsed.length === 0) {
    throw new StatementParseError('Nenhuma transação encontrada na planilha');
  }
  return parsed;
}

/**
 * Parses a Nubank XLSX export or its CSV equivalent. XLSX numeric cells are
 * kept as their original XML decimal strings by the reader, so money never
 * passes through a floating-point calculation.
 */
export async function parseNubankSpreadsheet(
  buffer: Buffer,
  filename: string
): Promise<ParsedStatementRow[]> {
  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    if (!text.trim()) throw new StatementParseError('Arquivo CSV vazio');
    const delimiter = detectCsvDelimiter(text);
    return parseRows(parseCsvText(text, delimiter));
  }

  if (!lowerName.endsWith('.xlsx')) {
    throw new StatementParseError('Formato não suportado: envie um arquivo .xlsx ou .csv');
  }

  try {
    const rows = await readSheet<RawExcelNumber>(buffer, {
      parseNumber: (value) => ({ __excelNumber: value }),
    });
    return parseRows(rows as SpreadsheetRow[]);
  } catch (error) {
    if (error instanceof StatementParseError) throw error;
    throw new StatementParseError(
      `Não foi possível ler a planilha XLSX: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

export class NubankXlsxAdapter implements BankStatementAdapter {
  readonly id = 'nubank-xlsx' as const;
  readonly bank = 'Nubank';
  readonly extensions = ['.xlsx', '.csv'] as const;

  async parseStatement(buffer: Buffer, filename: string): Promise<ParsedStatementRow[]> {
    return parseNubankSpreadsheet(buffer, filename);
  }
}
