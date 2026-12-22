import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';
import { computeImportHash } from '../src/domain/importer/hash.js';
import { normalizeMerchant } from '../src/domain/categorizer.js';
import { OfxAdapter, parseOfxStatement } from '../src/domain/importer/ofx-parser.js';
import {
  NubankXlsxAdapter,
  parseNubankSpreadsheet,
} from '../src/domain/importer/xlsx-parser.js';
import {
  StatementParseError,
  type ParsedStatementRow,
} from '../src/domain/importer/types.js';
import {
  MercadoPagoPdfAdapter,
  NubankPdfAdapter,
  parseMercadoPagoInvoicePages,
  SicrediPdfAdapter,
  UNRECOGNIZED_PDF_LAYOUT_MESSAGE,
  parseSicrediInvoicePages,
} from '../src/domain/importer/pdf-parsers.js';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function columnName(index: number): string {
  let name = '';
  let current = index + 1;
  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }
  return name;
}

/**
 * Builds a real, minimal OOXML workbook for tests. Inline strings and raw
 * numeric XML values avoid needing a spreadsheet writer dependency.
 */
function buildXlsx(rows: (string | number | null)[][]): Buffer {
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          if (value == null) return '';
          const reference = `${columnName(columnIndex)}${rowIndex + 1}`;
          if (typeof value === 'number') {
            return `<c r="${reference}"><v>${value}</v></c>`;
          }
          return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '</Types>'
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>'
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Extrato" sheetId="1" r:id="rId1"/></sheets>' +
        '</workbook>'
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>'
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        `<sheetData>${sheetRows}</sheetData>` +
        '</worksheet>'
    ),
  };

  return Buffer.from(zipSync(files, { level: 6 }));
}

describe('statement import hash', () => {
  it('is deterministic, account-scoped, and SHA-256 sized', () => {
    const first = computeImportHash(
      'acc_cc',
      '2026-01-15',
      -12345,
      normalizeMerchant('COOPER SUPERMERCADO'),
      'fit-1'
    );
    const repeated = computeImportHash(
      'acc_cc',
      '2026-01-15',
      -12345,
      normalizeMerchant('  PIX ENVIADO  COOPER SUPERMERCADO 42 '),
      'fit-1'
    );

    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(first, repeated);
    assert.notEqual(first, computeImportHash('acc_other', '2026-01-15', -12345, 'cooper supermercado', 'fit-1'));
    assert.notEqual(first, computeImportHash('acc_cc', '2026-01-16', -12345, 'cooper supermercado', 'fit-1'));
    assert.notEqual(first, computeImportHash('acc_cc', '2026-01-15', -12346, 'cooper supermercado', 'fit-1'));
    assert.notEqual(first, computeImportHash('acc_cc', '2026-01-15', -12345, 'cooper blumenau', 'fit-1'));
    assert.notEqual(first, computeImportHash('acc_cc', '2026-01-15', -12345, 'cooper supermercado', 'fit-2'));
  });

  it('treats absent, null, and blank external IDs identically and normalizes descriptions', () => {
    const absent = computeImportHash('acc_cc', '2026-01-15', -100, 'cooper', undefined);
    assert.equal(absent, computeImportHash('acc_cc', '2026-01-15', -100, 'cooper', null));
    assert.equal(absent, computeImportHash('acc_cc', '2026-01-15', -100, 'cooper', ''));
    assert.equal(absent, computeImportHash('acc_cc', '2026-01-15', -100, 'PIX ENVIADO COOPER 999'));
    assert.notEqual(absent, computeImportHash('acc_cc', '2026-01-15', -100, 'cooper', 'fit-9'));
  });

  it('rejects missing accounts, unsafe cents, and empty IDs', () => {
    assert.throws(() => computeImportHash('', '2026-01-15', -100, 'x'), /accountId/);
    assert.throws(() => computeImportHash('acc', '2026-01-15', 12.5, 'x'), /safe integer/);
  });
});

describe('OFX statement adapter', () => {
  const sgmlOfx = [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>',
    '<STMTTRN>',
    '<TRNTYPE>DEBIT',
    '<DTPOSTED>20260110120000[-3:BRT]',
    '<TRNAMT>-123.45',
    '<FITID>fit-001',
    '<NAME>COOPER SUPERMERCADO',
    '<MEMO>Compra no débito',
    '</STMTTRN>',
    '<STMTTRN>',
    '<TRNTYPE>CREDIT',
    '<DTPOSTED>20260115120000[-3:BRT]',
    '<TRNAMT>2500.00',
    '<FITID>fit-002',
    '<MEMO>Salário &amp; bônus',
    '</STMTTRN>',
    '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
  ].join('\n');

  it('parses unclosed SGML leaf tags, timestamps, signed cents, and XML entities', () => {
    const rows = parseOfxStatement(sgmlOfx);
    assert.deepEqual(rows, [
      {
        occurredDateISO: '2026-01-10',
        description: 'COOPER SUPERMERCADO',
        amountCents: -12345,
        externalId: 'fit-001',
      },
      {
        occurredDateISO: '2026-01-15',
        description: 'Salário & bônus',
        amountCents: 250000,
        externalId: 'fit-002',
      },
    ] satisfies ParsedStatementRow[]);
  });

  it('reads XML-style closing leaf tags, lowercase tags, and missing FITID', () => {
    const xml = [
      '<ofx><banktranlist>',
      '<stmttrn><trntype>DEBIT</trntype>',
      '<dtposted>20260203</dtposted><trnamt>-10.00</trnamt>',
      '<name>Padaria &amp; Café</name><memo>Almoço</memo></stmttrn>',
      '</banktranlist></ofx>',
    ].join('');
    assert.deepEqual(parseOfxStatement(xml), [
      {
        occurredDateISO: '2026-02-03',
        description: 'Padaria & Café',
        amountCents: -1000,
        externalId: null,
      },
    ]);
  });

  it('parses a decimal comma and falls back to MEMO when NAME is absent', () => {
    const [row] = parseOfxStatement(
      '<STMTTRN><DTPOSTED>20260401</DTPOSTED><TRNAMT>-12,34</TRNAMT><MEMO>Padaria</MEMO></STMTTRN>'
    );
    assert.equal(row.amountCents, -1234);
    assert.equal(row.description, 'Padaria');
    assert.equal(row.externalId, null);
  });

  it('throws a typed parse error for malformed or empty OFX input', () => {
    assert.throws(
      () => parseOfxStatement('<OFX></OFX>'),
      (error: unknown) =>
        error instanceof StatementParseError &&
        error.code === 'INVALID_STATEMENT' &&
        /Nenhuma transação/.test(error.message)
    );
    assert.throws(
      () => parseOfxStatement('<STMTTRN><DTPOSTED>20260101</DTPOSTED></STMTTRN>'),
      /sem DTPOSTED ou TRNAMT/
    );
    assert.throws(
      () =>
        parseOfxStatement(
          '<STMTTRN><DTPOSTED>20261340</DTPOSTED><TRNAMT>-10.00</TRNAMT></STMTTRN>'
        ),
      /Invalid statement date/
    );
  });

  it('exposes the common adapter contract', async () => {
    const adapter = new OfxAdapter();
    assert.equal(adapter.id, 'ofx');
    assert.deepEqual(adapter.extensions, ['.ofx']);
    const rows = await adapter.parseStatement(Buffer.from(sgmlOfx, 'utf8'), 'extrato.ofx');
    assert.equal(rows.length, 2);
  });
});

describe('Nubank XLSX and CSV adapter', () => {
  it('parses a real XLSX workbook with numeric and text money cells', async () => {
    const workbook = buildXlsx([
      ['Extrato Nubank'],
      [],
      ['Data', 'Valor', 'Identificador', 'Descrição'],
      ['15/01/2026', -123.45, 'id-001', 'COOPER SUPERMERCADO'],
      ['16/01/2026', 2500.5, 'id-002', 'Salário'],
      ['17/01/2026', '1.500,00', 'id-003', 'Entrada formatada'],
    ]);

    const rows = await parseNubankSpreadsheet(workbook, 'extrato.xlsx');
    assert.deepEqual(rows, [
      {
        occurredDateISO: '2026-01-15',
        description: 'COOPER SUPERMERCADO',
        amountCents: -12345,
        externalId: 'id-001',
      },
      {
        occurredDateISO: '2026-01-16',
        description: 'Salário',
        amountCents: 250050,
        externalId: 'id-002',
      },
      {
        occurredDateISO: '2026-01-17',
        description: 'Entrada formatada',
        amountCents: 150000,
        externalId: 'id-003',
      },
    ]);
  });

  it('parses a BOM-prefixed semicolon CSV with quoted currency and descriptions', async () => {
    const csv =
      '\uFEFFData;Valor;Identificador;Descrição\r\n' +
      '15/01/2026;"-R$ 1.234,56";abc-1;COOPER SUPERMERCADO\r\n' +
      '16/01/2026;2500,50;abc-2;"Salário, bônus"\r\n';
    const rows = await parseNubankSpreadsheet(Buffer.from(csv, 'utf8'), 'EXTRATO.CSV');

    assert.deepEqual(rows, [
      {
        occurredDateISO: '2026-01-15',
        description: 'COOPER SUPERMERCADO',
        amountCents: -123456,
        externalId: 'abc-1',
      },
      {
        occurredDateISO: '2026-01-16',
        description: 'Salário, bônus',
        amountCents: 250050,
        externalId: 'abc-2',
      },
    ]);
  });

  it('parses comma CSV with header preamble, ISO dates, and escaped quotes', async () => {
    const csv = [
      'Extrato conta',
      'Data,Valor,Identificador,Descrição',
      '2026-02-01,-10.25,id-a,"COOPER, ""CENTRO"""',
      '2026-02-02,0.10,id-b,Café',
    ].join('\n');
    const rows = await parseNubankSpreadsheet(Buffer.from(csv), 'extrato.csv');

    assert.equal(rows.length, 2);
    assert.equal(rows[0].occurredDateISO, '2026-02-01');
    assert.equal(rows[0].amountCents, -1025);
    assert.equal(rows[0].description, 'COOPER, "CENTRO"');
    assert.equal(rows[1].amountCents, 10);
  });

  it('uses absent identifiers as null, skips empty rows, and defaults empty descriptions', async () => {
    const csv = [
      'Data,Valor,Identificador,Descrição',
      '01/03/2026,-5.00,,',
      ',,,,',
      '02/03/2026,6.00,,Depósito',
    ].join('\n');
    const rows = await parseNubankSpreadsheet(Buffer.from(csv), 'nubank.csv');
    assert.deepEqual(rows, [
      {
        occurredDateISO: '2026-03-01',
        description: 'Lançamento importado',
        amountCents: -500,
        externalId: null,
      },
      {
        occurredDateISO: '2026-03-02',
        description: 'Depósito',
        amountCents: 600,
        externalId: null,
      },
    ]);
  });

  it('reports unrecognized headers, malformed rows, invalid precision, and empty files', async () => {
    await assert.rejects(
      parseNubankSpreadsheet(Buffer.from('Data,Valor\n01/01/2026,-5.00'), 'x.csv'),
      (error: unknown) =>
        error instanceof StatementParseError && /Layout da planilha/.test(error.message)
    );
    await assert.rejects(
      parseNubankSpreadsheet(
        Buffer.from('Data,Valor,Identificador,Descrição\n31/02/2026,-5.00,a,X'),
        'x.csv'
      ),
      /Linha 2: Invalid statement date/
    );
    await assert.rejects(
      parseNubankSpreadsheet(
        Buffer.from('Data,Valor,Identificador,Descrição\n01/01/2026,1.2345,a,X'),
        'x.csv'
      ),
      /precision below one cent/
    );
    await assert.rejects(parseNubankSpreadsheet(Buffer.alloc(0), 'x.csv'), /vazio/);
    await assert.rejects(
      parseNubankSpreadsheet(Buffer.from('abc'), 'x.pdf'),
      /Formato não suportado/
    );
  });

  it('exposes the common adapter contract', async () => {
    const adapter = new NubankXlsxAdapter();
    assert.equal(adapter.id, 'nubank-xlsx');
    assert.deepEqual(adapter.extensions, ['.xlsx', '.csv']);
    const csv = 'Data,Valor,Identificador,Descrição\n01/01/2026,-5.00,id-1,Café';
    const rows = await adapter.parseStatement(Buffer.from(csv), 'extrato.csv');
    assert.equal(rows.length, 1);
  });
});

function comparisonFingerprint(rows: ParsedStatementRow[]): string[] {
  return rows
    .map(
      (row) =>
        `${row.occurredDateISO}|${row.amountCents}|${normalizeMerchant(row.description)}`
    )
    .sort();
}

async function fixtureBuffer(name: string): Promise<Buffer> {
  return readFile(new URL(`./fixtures/${name}`, import.meta.url));
}

describe('real bank fixture coverage', () => {
  it('parses Nubank OFX, CSV, and PDF statement with identical normalized rows', async () => {
    const ofxName = 'NU_872669096_01DEZ2026_20DEZ2026.ofx';
    const csvName = 'NU_872669096_01DEZ2026_20DEZ2026.csv';
    const pdfName = 'NU_872669096_01DEZ2026_20DEZ2026.pdf';
    const [ofx, csv, pdf] = await Promise.all([
      new OfxAdapter().parseStatement(await fixtureBuffer(ofxName), ofxName),
      new NubankXlsxAdapter().parseStatement(await fixtureBuffer(csvName), csvName),
      new NubankPdfAdapter().parseStatement(await fixtureBuffer(pdfName), pdfName),
    ]);

    assert.equal(ofx.length, 66);
    assert.equal(csv.length, 66);
    assert.equal(pdf.length, 66);
    assert.equal(ofx.reduce((sum, row) => sum + row.amountCents, 0), -378638);
    assert.equal(pdf.reduce((sum, row) => sum + row.amountCents, 0), -378638);
    assert.deepEqual(comparisonFingerprint(pdf), comparisonFingerprint(csv));
    assert.deepEqual(comparisonFingerprint(ofx), comparisonFingerprint(csv));
    assert.ok(ofx.every((row) => row.externalId));
    assert.ok(csv.every((row) => row.externalId));
    assert.ok(pdf.every((row) => row.externalId === null));
    assert.equal(pdf.map((row) => row.occurredDateISO).sort()[0], '2026-12-01');
    assert.equal(pdf.map((row) => row.occurredDateISO).sort().at(-1), '2026-12-20');
  });

  it('keeps reused OFX FITIDs as distinct transaction hashes', async () => {
    const name = 'Nubank_2027-01-11.ofx';
    const rows = await new OfxAdapter().parseStatement(await fixtureBuffer(name), name);
    const identifiers = new Set(rows.map((row) => row.externalId));
    const hashes = new Set(
      rows.map((row) =>
        computeImportHash(
          'acc_card',
          row.occurredDateISO,
          row.amountCents,
          row.description,
          row.externalId
        )
      )
    );

    assert.equal(rows.length, 17);
    assert.equal(identifiers.size, 13);
    assert.equal(hashes.size, rows.length);
    assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), -55640);
  });

  it('parses Sicredi CSV and PDF account statements identically', async () => {
    const csvName = 'Sicredi_Extrato.csv';
    const pdfName = 'Sicredi_Extrato-1.pdf';
    const csv = await new NubankXlsxAdapter().parseStatement(await fixtureBuffer(csvName), csvName);
    const pdf = await new SicrediPdfAdapter().parseStatement(await fixtureBuffer(pdfName), pdfName);

    assert.equal(csv.length, 3);
    assert.equal(pdf.length, 3);
    assert.equal(pdf.reduce((sum, row) => sum + row.amountCents, 0), 337534);
    assert.deepEqual(comparisonFingerprint(pdf), comparisonFingerprint(csv));
    assert.deepEqual(pdf.map((row) => row.occurredDateISO), [
      '2026-12-07',
      '2026-12-09',
      '2026-12-11',
    ]);
  });

  it('parses the Mercado Pago account statement including wrapped descriptions', async () => {
    const name = 'extrato mercado pago.pdf';
    const rows = await new MercadoPagoPdfAdapter().parseStatement(
      await fixtureBuffer(name),
      name
    );

    assert.equal(rows.length, 37);
    assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), 793);
    assert.ok(rows.every((row) => row.externalId && /^\d+$/.test(row.externalId)));
    assert.equal(rows[0].occurredDateISO, '2026-11-01');
    assert.equal(rows.at(-1)?.occurredDateISO, '2026-11-30');
    assert.ok(rows.some((row) => row.amountCents === -250000));
    assert.ok(rows.some((row) => row.amountCents === 300000));
    assert.ok(rows.every((row) => row.description.length > 0));
  });

  it('parses the Mercado Pago invoice, infers installment years, and reconciles charges', async () => {
    const name = 'fatura mercado pago.pdf';
    const rows = await new MercadoPagoPdfAdapter().parseStatement(
      await fixtureBuffer(name),
      name
    );
    const credits = rows.filter((row) => row.amountCents > 0);
    const debits = rows.filter((row) => row.amountCents < 0);

    assert.equal(rows.length, 26);
    assert.equal(credits.length, 1);
    assert.equal(credits[0].amountCents, 175548);
    assert.match(credits[0].description, /Débito automático da fatura/i);
    assert.equal(debits.length, 25);
    assert.equal(debits.reduce((sum, row) => sum + row.amountCents, 0), -134977);
    assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), 40571);
    assert.equal(rows.map((row) => row.occurredDateISO).sort()[0], '2026-03-22');
    assert.equal(rows.map((row) => row.occurredDateISO).sort().at(-1), '2026-11-28');
    assert.ok(rows.some((row) => row.description.includes('Parcela 9 de 10')));
    assert.ok(rows.every((row) => row.externalId === null));
  });

  it('parses the Sicredi invoice, maps payments as credits, and reconciles purchases', async () => {
    const name = 'fatura sicredi.pdf';
    const rows = await new SicrediPdfAdapter().parseStatement(
      await fixtureBuffer(name),
      name
    );
    const credits = rows.filter((row) => row.amountCents > 0);
    const debits = rows.filter((row) => row.amountCents < 0);

    assert.equal(rows.length, 36);
    assert.equal(credits.length, 1);
    assert.equal(credits[0].amountCents, 177430);
    assert.match(credits[0].description, /Pagamento De Fatura/i);
    assert.equal(debits.length, 35);
    assert.equal(debits.reduce((sum, row) => sum + row.amountCents, 0), -161466);
    assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), 15964);
    assert.equal(rows.map((row) => row.occurredDateISO).sort()[0], '2026-08-08');
    assert.equal(rows.map((row) => row.occurredDateISO).sort().at(-1), '2026-11-29');
    assert.ok(rows.every((row) => row.description.length > 0));
    assert.ok(rows.every((row) => row.externalId === null));
  });

  it('returns the specified unrecognized-layout error instead of guessing', async () => {
    assert.equal(
      UNRECOGNIZED_PDF_LAYOUT_MESSAGE,
      'Layout PDF não reconhecido; envie um exemplo anonimizado para adicionar o adaptador'
    );
    assert.throws(
      () => parseMercadoPagoInvoicePages(['This is not a Mercado Pago invoice']),
      (error: unknown) =>
        error instanceof StatementParseError &&
        error.code === 'UNRECOGNIZED_LAYOUT' &&
        error.message === UNRECOGNIZED_PDF_LAYOUT_MESSAGE
    );
    assert.throws(
      () => parseSicrediInvoicePages(['This is not a Sicredi invoice']),
      (error: unknown) =>
        error instanceof StatementParseError && error.code === 'UNRECOGNIZED_LAYOUT'
    );
    await assert.rejects(
      new NubankPdfAdapter().parseStatement(Buffer.from('not a pdf'), 'unknown.pdf'),
      (error: unknown) =>
        error instanceof StatementParseError && error.code === 'INVALID_STATEMENT'
    );
  });
});
