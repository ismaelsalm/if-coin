export type StatementAdapterId =
  | 'ofx'
  | 'nubank-xlsx'
  | 'nubank-pdf'
  | 'mercado-pago-pdf'
  | 'sicredi-pdf';

export type StatementErrorCode = 'INVALID_STATEMENT' | 'UNRECOGNIZED_LAYOUT';

/**
 * One normalized statement row. Amounts are signed integer cents: debits are
 * negative and credits are positive. Dates are calendar dates in YYYY-MM-DD.
 */
export interface ParsedStatementRow {
  occurredDateISO: string;
  description: string;
  amountCents: number;
  externalId: string | null;
}

export type ParsedTransaction = ParsedStatementRow;

/**
 * Shared adapter boundary. OFX, spreadsheet, and PDF implementations all
 * return the same normalized rows, allowing heavy parsers to move to a
 * sidecar later without changing callers.
 */
export interface BankStatementAdapter {
  readonly id: StatementAdapterId;
  readonly bank: string;
  readonly extensions: readonly string[];
  parseStatement(buffer: Buffer, filename: string): Promise<ParsedStatementRow[]>;
}

export class StatementParseError extends Error {
  constructor(
    message: string,
    readonly code: StatementErrorCode = 'INVALID_STATEMENT'
  ) {
    super(message);
    this.name = 'StatementParseError';
  }
}
