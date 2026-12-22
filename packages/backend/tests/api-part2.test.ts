import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';
import { buildApp } from '../src/app.js';
import { MemoryIfcoinRepository } from '../src/repositories/memory-repo.js';

type TestApp = ReturnType<typeof buildApp>;

function auth(workspaceId = 'ws_personal'): Record<string, string> {
  return { 'x-workspace-id': workspaceId };
}

async function accountsOf(app: TestApp, workspaceId = 'ws_personal') {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/accounts',
    headers: auth(workspaceId),
  });
  assert.equal(response.statusCode, 200);
  return response.json() as {
    accounts: { id: string; currentBalanceCents: number }[];
    summary: { netWorthCents: number };
  };
}

async function balanceOf(app: TestApp, accountId: string, workspaceId = 'ws_personal') {
  const body = await accountsOf(app, workspaceId);
  return body.accounts.find((account) => account.id === accountId)?.currentBalanceCents;
}

async function categoriesOf(app: TestApp, workspaceId = 'ws_personal') {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/categories',
    headers: auth(workspaceId),
  });
  assert.equal(response.statusCode, 200);
  return response.json() as { id: string; name: string; kind: string }[];
}

async function categoryByName(app: TestApp, name: string, workspaceId = 'ws_personal') {
  const category = (await categoriesOf(app, workspaceId)).find((item) => item.name === name);
  assert.ok(category, `missing category ${name}`);
  return category;
}

function multipartBody(
  fields: Record<string, string>,
  file: { filename: string; content: Buffer }
): { payload: Buffer; contentType: string } {
  const boundary = `----ifcoinApiTest${Date.now()}${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8'
      )
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename.replaceAll('"', '')}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf8'
    ),
    file.content,
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  );
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function fixture(name: string): Promise<Buffer> {
  return readFile(new URL(`./fixtures/${name}`, import.meta.url));
}

async function previewUpload(
  app: TestApp,
  options: {
    filename: string;
    buffer: Buffer;
    accountId: string;
    workspaceId?: string;
    bankHint?: string;
  }
) {
  const workspaceId = options.workspaceId ?? 'ws_personal';
  const multipart = multipartBody(
    {
      accountId: options.accountId,
      ...(options.bankHint ? { bankHint: options.bankHint } : {}),
    },
    { filename: options.filename, content: options.buffer }
  );
  return app.inject({
    method: 'POST',
    url: '/api/v1/imports/preview',
    headers: { ...auth(workspaceId), 'content-type': multipart.contentType },
    payload: multipart.payload,
  });
}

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

function buildXlsx(rows: (string | number | null)[][]): Buffer {
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          if (value == null) return '';
          const reference = `${columnName(columnIndex)}${rowIndex + 1}`;
          return typeof value === 'number'
            ? `<c r="${reference}"><v>${value}</v></c>`
            : `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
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

function buildUnrelatedPdf(): Buffer {
  const stream = 'BT /F1 12 Tf 72 720 Td (Unrelated document layout) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

describe('Part 2 API: categories and spreadsheet ledger', () => {
  it('lists seeded categories and creates workspace-scoped categories', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);

    const categories = await categoriesOf(app);
    assert.equal(categories.length, 10);
    assert.ok(categories.some((category) => category.name === 'Casa / Móveis'));
    assert.equal((await categoriesOf(app, 'ws_venture')).length, 10);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/categories',
      headers: auth(),
      payload: { name: 'Pets', color: '#123456' },
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().kind, 'EXPENSE');
    assert.equal(created.json().color, '#123456');

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/v1/categories',
      headers: auth(),
      payload: { name: 'Pets' },
    });
    assert.equal(duplicate.statusCode, 409);
    assert.equal(duplicate.json().code, 'CONFLICT');

    const missingWorkspace = await app.inject({
      method: 'GET',
      url: '/api/v1/categories',
    });
    assert.equal(missingWorkspace.statusCode, 400);
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/categories',
      headers: auth('ws_unknown'),
    });
    assert.equal(forbidden.statusCode, 403);
    await app.close();
  });

  it('creates, filters, edits, toggles status, voids, and learns rules with atomic balances', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const food = await categoryByName(app, 'Alimentação');
    const renda = await categoryByName(app, 'Renda');
    const checkingId = 'acc_nubank_cc';
    const initialBalance = (await balanceOf(app, checkingId))!;

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: checkingId,
        amountCents: -10000,
        description: 'COOPER SUPERMERCADO',
        categoryId: food.id,
        occurredAt: '2027-02-10',
      },
    });
    assert.equal(created.statusCode, 201);
    const expense = created.json().entries[0];
    assert.equal(expense.status, 'CLEARED');
    assert.equal(expense.categoryName, 'Alimentação');
    assert.equal(expense.accountName, 'Nubank Corrente');
    assert.equal(created.json().installmentPlan, null);
    assert.equal(await balanceOf(app, checkingId), initialBalance - 10000);

    const ruleSuggestion = await app.inject({
      method: 'POST',
      url: '/api/v1/categorize/suggest',
      headers: auth(),
      payload: { description: 'PIX ENVIADO COOPER SUPERMERCADO 999' },
    });
    assert.equal(ruleSuggestion.statusCode, 200);
    assert.equal(ruleSuggestion.json().source, 'RULE');
    assert.equal(ruleSuggestion.json().categoryId, food.id);
    assert.equal(ruleSuggestion.json().confidence, 1);

    const mlSuggestion = await app.inject({
      method: 'POST',
      url: '/api/v1/categorize/suggest',
      headers: auth(),
      payload: { description: 'COOPER BLUMENAU' },
    });
    assert.equal(mlSuggestion.json().source, 'ML_NAIVE_BAYES');
    assert.equal(mlSuggestion.json().categoryId, food.id);
    assert.ok(mlSuggestion.json().confidence >= 0.45);

    const income = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: checkingId,
        amountCents: 500000,
        description: 'Salário fevereiro',
        categoryId: renda.id,
        occurredAt: '2027-02-05',
      },
    });
    assert.equal(income.statusCode, 201);
    assert.equal(income.json().entries[0].type, 'INCOME');

    const pending = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: checkingId,
        amountCents: -2500,
        description: 'Internet',
        occurredAt: '2027-02-11',
        status: 'PENDING',
      },
    });
    assert.equal(pending.statusCode, 201);
    assert.equal(pending.json().entries[0].status, 'PENDING');
    assert.equal(await balanceOf(app, checkingId), initialBalance - 10000 + 500000 - 2500);

    const month = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-02&groupInstallments=true',
      headers: auth(),
    });
    assert.equal(month.statusCode, 200);
    assert.equal(month.json().entries.length, 3);
    assert.deepEqual(month.json().totals, {
      incomeCents: 500000,
      expenseCents: -12500,
      netCents: 487500,
    });
    assert.deepEqual(month.json().installmentGroups, []);

    const filtered = await app.inject({
      method: 'GET',
      url: `/api/v1/ledger?month=2027-02&accountId=${checkingId}&categoryId=${food.id}&search=cooper`,
      headers: auth(),
    });
    assert.equal(filtered.json().entries.length, 1);
    assert.equal(filtered.json().entries[0].id, expense.id);
    assert.deepEqual(filtered.json().totals, {
      incomeCents: 0,
      expenseCents: -10000,
      netCents: -10000,
    });

    const balanceBeforeToggle = await balanceOf(app, checkingId);
    const toPending = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
      payload: { status: 'PENDING' },
    });
    assert.equal(toPending.statusCode, 200);
    assert.equal(toPending.json().status, 'PENDING');
    assert.equal(await balanceOf(app, checkingId), balanceBeforeToggle);
    const toCleared = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
      payload: { status: 'CLEARED' },
    });
    assert.equal(toCleared.json().status, 'CLEARED');

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
      payload: { description: 'COOPER BLUMENAU' },
    });
    assert.equal(renamed.statusCode, 200);
    const learnedEdit = await app.inject({
      method: 'POST',
      url: '/api/v1/categorize/suggest',
      headers: auth(),
      payload: { description: 'COOPER BLUMENAU' },
    });
    assert.equal(learnedEdit.json().source, 'RULE');
    assert.equal(learnedEdit.json().categoryId, food.id);

    const repriced = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
      payload: { amountCents: -12000 },
    });
    assert.equal(repriced.statusCode, 200);
    assert.equal(repriced.json().amountCents, -12000);
    assert.equal(await balanceOf(app, checkingId), initialBalance + 500000 - 2500 - 12000);

    const voids = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
    });
    assert.equal(voids.statusCode, 200);
    assert.equal(voids.json().status, 'VOID');
    const afterVoidBalance = initialBalance + 500000 - 2500;
    assert.equal(await balanceOf(app, checkingId), afterVoidBalance);
    const voidAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
    });
    assert.equal(voidAgain.statusCode, 200);
    assert.equal(await balanceOf(app, checkingId), afterVoidBalance);

    const afterVoid = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-02',
      headers: auth(),
    });
    assert.equal(afterVoid.json().entries.length, 2);
    assert.equal(afterVoid.json().entries.some((entry: { id: string }) => entry.id === expense.id), false);
    assert.deepEqual(afterVoid.json().totals, {
      incomeCents: 500000,
      expenseCents: -2500,
      netCents: 497500,
    });
    const editVoided = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${expense.id}`,
      headers: auth(),
      payload: { description: 'Cannot edit' },
    });
    assert.equal(editVoided.statusCode, 400);
    assert.equal(editVoided.json().code, 'VALIDATION');

    const foreignCategory = (await categoriesOf(app, 'ws_apartamento'))[0];
    const invalidCategory = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${income.json().entries[0].id}`,
      headers: auth(),
      payload: { categoryId: foreignCategory.id },
    });
    assert.equal(invalidCategory.statusCode, 400);
    assert.equal(await balanceOf(app, checkingId), afterVoidBalance);
    const invalidMonth = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-13',
      headers: auth(),
    });
    assert.equal(invalidMonth.statusCode, 400);
    const missing = await app.inject({
      method: 'PATCH',
      url: '/api/v1/ledger/led_missing',
      headers: auth(),
      payload: { description: 'Nope' },
    });
    assert.equal(missing.statusCode, 404);
    await app.close();
  });
});

describe('Part 2 API: CLI, installments, and transfers', () => {
  it('records CLI installments, respects card closing day, and rejects ambiguous aliases', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const cardId = 'acc_nubank_uv';
    const checkingId = 'acc_nubank_cc';
    const cardBefore = (await balanceOf(app, cardId))!;
    const checkingBefore = (await balanceOf(app, checkingId))!;

    const cli = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: { cli: '100x3 Cooper @cartao #supermercado' },
    });
    assert.equal(cli.statusCode, 201);
    const result = cli.json();
    assert.equal(result.entries.length, 3);
    assert.deepEqual(result.entries.map((entry: { amountCents: number }) => entry.amountCents), [
      -10000, -10000, -10000,
    ]);
    assert.deepEqual(result.entries.map((entry: { installmentIndex: number }) => entry.installmentIndex), [
      1, 2, 3,
    ]);
    assert.equal(result.installmentPlan.installmentCount, 3);
    assert.equal(result.installmentPlan.totalAmountCents, -30000);
    assert.equal(result.installmentPlan.categoryId, null);
    assert.ok(result.entries.every((entry: { description: string }) => entry.description === 'Cooper'));
    assert.ok(result.entries.every((entry: { occurredAt: string }) => entry.occurredAt.slice(8, 10) === '25'));
    assert.equal(await balanceOf(app, cardId), cardBefore - 30000);
    const firstMonth = result.entries[0].occurredAt.slice(0, 7);
    const grouped = await app.inject({
      method: 'GET',
      url: `/api/v1/ledger?month=${firstMonth}&accountId=${cardId}&groupInstallments=true`,
      headers: auth(),
    });
    const group = grouped.json().installmentGroups.find(
      (candidate: { planId: string }) => candidate.planId === result.installmentPlan.id
    );
    assert.equal(group.entries.length, 1);
    assert.equal(group.installmentCount, 3);
    assert.equal(group.entries[0].installmentIndex, 1);

    const income = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: { cli: '+5500 Salário @corrente #renda' },
    });
    assert.equal(income.statusCode, 201);
    assert.equal(income.json().entries[0].type, 'INCOME');
    assert.equal(income.json().entries[0].amountCents, 550000);
    assert.equal(await balanceOf(app, checkingId), checkingBefore + 550000);

    const rawInstallment = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: cardId,
        amountCents: -10000,
        description: 'Notebook',
        installmentCount: 3,
        occurredAt: '2027-03-26',
      },
    });
    assert.equal(rawInstallment.statusCode, 201);
    assert.deepEqual(
      rawInstallment.json().entries.map((entry: { amountCents: number }) => entry.amountCents),
      [-3334, -3333, -3333]
    );
    assert.deepEqual(
      rawInstallment.json().entries.map((entry: { occurredAt: string }) => entry.occurredAt.slice(0, 10)),
      ['2027-04-25', '2027-05-25', '2027-06-25']
    );
    assert.equal(await balanceOf(app, cardId), cardBefore - 40000);
    assert.equal(
      rawInstallment.json().entries.reduce(
        (sum: number, entry: { amountCents: number }) => sum + entry.amountCents,
        0
      ),
      rawInstallment.json().installmentPlan.totalAmountCents
    );

    const ambiguous = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: { cli: '+100 Teste @nubank' },
    });
    assert.equal(ambiguous.statusCode, 400);
    assert.equal(ambiguous.json().code, 'INVALID_CLI');
    assert.equal(await balanceOf(app, cardId), cardBefore - 40000);
    await app.close();
  });

  it('creates and voids both transfer legs atomically, keeps net worth unchanged, and enforces delegation', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const checkingId = 'acc_nubank_cc';
    const investmentId = 'acc_xp_inv';
    const before = await accountsOf(app);
    const checkingBefore = before.accounts.find((account) => account.id === checkingId)!.currentBalanceCents;
    const investmentBefore = before.accounts.find((account) => account.id === investmentId)!.currentBalanceCents;
    const netWorthBefore = before.summary.netWorthCents;

    const transfer = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger/transfer',
      headers: auth(),
      payload: {
        fromAccountId: checkingId,
        toAccountId: investmentId,
        amountCents: 50000,
        occurredAt: '2027-01-05',
        description: 'Aplicação mensal',
      },
    });
    assert.equal(transfer.statusCode, 201);
    const transferBody = transfer.json();
    assert.equal(transferBody.entries.length, 2);
    assert.equal(transferBody.entries[0].amountCents, -50000);
    assert.equal(transferBody.entries[1].amountCents, 50000);
    assert.equal(transferBody.entries[0].type, 'TRANSFER');
    assert.equal(transferBody.entries[0].transferGroupId, transferBody.transferGroupId);
    assert.equal(transferBody.entries[1].transferGroupId, transferBody.transferGroupId);

    const during = await accountsOf(app);
    assert.equal(
      during.accounts.find((account) => account.id === checkingId)!.currentBalanceCents,
      checkingBefore - 50000
    );
    assert.equal(
      during.accounts.find((account) => account.id === investmentId)!.currentBalanceCents,
      investmentBefore + 50000
    );
    assert.equal(during.summary.netWorthCents, netWorthBefore);

    const transferMonth = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-01&search=Aplicação',
      headers: auth(),
    });
    assert.equal(transferMonth.json().entries.length, 2);
    assert.deepEqual(transferMonth.json().totals, {
      incomeCents: 50000,
      expenseCents: -50000,
      netCents: 0,
    });

    const mutateLeg = await app.inject({
      method: 'PATCH',
      url: `/api/v1/ledger/${transferBody.entries[0].id}`,
      headers: auth(),
      payload: { amountCents: -60000 },
    });
    assert.equal(mutateLeg.statusCode, 400);
    assert.equal((await accountsOf(app)).summary.netWorthCents, netWorthBefore);

    const voidLeg = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${transferBody.entries[0].id}`,
      headers: auth(),
    });
    assert.equal(voidLeg.statusCode, 200);
    assert.equal(voidLeg.json().status, 'VOID');
    const afterVoid = await accountsOf(app);
    assert.equal(
      afterVoid.accounts.find((account) => account.id === checkingId)!.currentBalanceCents,
      checkingBefore
    );
    assert.equal(
      afterVoid.accounts.find((account) => account.id === investmentId)!.currentBalanceCents,
      investmentBefore
    );
    assert.equal(afterVoid.summary.netWorthCents, netWorthBefore);
    const otherLeg = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-01&search=Aplicação',
      headers: auth(),
    });
    assert.equal(otherLeg.json().entries.length, 0);

    const sameAccount = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger/transfer',
      headers: auth(),
      payload: { fromAccountId: checkingId, toAccountId: checkingId, amountCents: 100 },
    });
    assert.equal(sameAccount.statusCode, 400);
    assert.equal((await accountsOf(app)).summary.netWorthCents, netWorthBefore);

    const user = await repo.getDefaultUser();
    await repo.delegateAccount(investmentId, user.id, {
      targetWorkspaceId: 'ws_apartamento',
      canWrite: false,
    });
    const readOnly = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth('ws_apartamento'),
      payload: {
        accountId: investmentId,
        amountCents: -1000,
        description: 'Taxa compartilhada',
        occurredAt: '2027-01-06',
      },
    });
    assert.equal(readOnly.statusCode, 403);
    assert.equal(readOnly.json().code, 'FORBIDDEN');
    assert.equal(
      (await accountsOf(app)).accounts.find((account) => account.id === investmentId)!.currentBalanceCents,
      investmentBefore
    );

    await repo.delegateAccount(investmentId, user.id, {
      targetWorkspaceId: 'ws_apartamento',
      canWrite: true,
    });
    const apartmentCategory = (await categoriesOf(app, 'ws_apartamento'))[0];
    const allowed = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth('ws_apartamento'),
      payload: {
        accountId: investmentId,
        amountCents: -1000,
        description: 'Taxa compartilhada',
        occurredAt: '2027-01-06',
        categoryId: apartmentCategory.id,
      },
    });
    assert.equal(allowed.statusCode, 201);
    assert.equal(allowed.json().entries[0].workspaceId, 'ws_apartamento');
    assert.equal(
      (await accountsOf(app)).accounts.find((account) => account.id === investmentId)!.currentBalanceCents,
      investmentBefore - 1000
    );
    const personalView = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-01&search=Taxa',
      headers: auth(),
    });
    assert.equal(personalView.json().entries.length, 0);
    const apartmentView = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2027-01&search=Taxa',
      headers: auth('ws_apartamento'),
    });
    assert.equal(apartmentView.json().entries.length, 1);
    await app.close();
  });
});

describe('Part 2 API: statement import workflow', () => {
  it('previews OFX, commits selected rows, detects OFX/XLSX duplicates, and learns rules', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const accountId = 'acc_nubank_cc';
    const food = await categoryByName(app, 'Alimentação');
    const startingBalance = (await balanceOf(app, accountId))!;

    const ofxName = 'NU_872669096_01DEZ2026_20DEZ2026.ofx';
    const preview = await previewUpload(app, {
      filename: ofxName,
      buffer: await fixture(ofxName),
      accountId,
    });
    assert.equal(preview.statusCode, 200);
    const previewBody = preview.json();
    assert.equal(previewBody.adapterId, 'ofx');
    assert.equal(previewBody.filename, ofxName);
    assert.equal(previewBody.rows.length, 66);
    assert.deepEqual(previewBody.summary, { totalRows: 66, duplicateRows: 0, newRows: 66 });
    assert.ok(previewBody.rows.every((row: { isDuplicate: boolean; selected: boolean }) => !row.isDuplicate && row.selected));
    assert.ok(previewBody.rows.every((row: { importHash: string }) => /^[a-f0-9]{64}$/.test(row.importHash)));
    assert.ok(previewBody.rows.every((row: { externalId: string | null }) => row.externalId));

    const selected = previewBody.rows.slice(0, 5).map((row: Record<string, unknown>) => ({
      occurredDateISO: row.occurredDateISO,
      description: row.description,
      amountCents: row.amountCents,
      externalId: row.externalId,
      categoryId: food.id,
    }));
    const expectedTotal = selected.reduce((sum: number, row: { amountCents: number }) => sum + row.amountCents, 0);
    const committed = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/commit',
      headers: auth(),
      payload: { accountId, rows: selected },
    });
    assert.equal(committed.statusCode, 201);
    assert.equal(committed.json().importedCount, 5);
    assert.equal(committed.json().skippedDuplicateCount, 0);
    assert.equal(committed.json().totalAmountCents, expectedTotal);
    assert.equal(committed.json().entries.length, 5);
    assert.equal(await balanceOf(app, accountId), startingBalance + expectedTotal);
    assert.ok(committed.json().entries.every((entry: { categoryName: string }) => entry.categoryName === 'Alimentação'));

    const learned = await app.inject({
      method: 'POST',
      url: '/api/v1/categorize/suggest',
      headers: auth(),
      payload: { description: previewBody.rows[0].description },
    });
    assert.equal(learned.statusCode, 200);
    assert.equal(learned.json().source, 'RULE');
    assert.equal(learned.json().categoryId, food.id);

    const secondPreview = await previewUpload(app, {
      filename: ofxName,
      buffer: await fixture(ofxName),
      accountId,
    });
    assert.equal(secondPreview.statusCode, 200);
    assert.equal(secondPreview.json().summary.duplicateRows, 5);
    assert.equal(secondPreview.json().summary.newRows, 61);
    assert.ok(
      secondPreview.json().rows
        .slice(0, 5)
        .every(
          (row: { isDuplicate: boolean; selected: boolean; duplicateReason: string }) =>
            row.isDuplicate && !row.selected && row.duplicateReason === 'IMPORT_HASH'
        )
    );
    const duplicateCommit = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/commit',
      headers: auth(),
      payload: { accountId, rows: selected },
    });
    assert.equal(duplicateCommit.statusCode, 201);
    assert.equal(duplicateCommit.json().importedCount, 0);
    assert.equal(duplicateCommit.json().skippedDuplicateCount, 5);
    assert.equal(await balanceOf(app, accountId), startingBalance + expectedTotal);

    const first = previewBody.rows[0];
    const [year, month, day] = first.occurredDateISO.split('-');
    const workbook = buildXlsx([
      ['Data', 'Valor', 'Identificador', 'Descrição'],
      [`${day}/${month}/${year}`, first.amountCents / 100, first.externalId, first.description],
      ['05/01/2027', -42.5, 'xlsx-new-001', 'PADARIA NOVA'],
    ]);
    const xlsxPreview = await previewUpload(app, {
      filename: 'extrato-nubank.xlsx',
      buffer: workbook,
      accountId,
    });
    assert.equal(xlsxPreview.statusCode, 200);
    assert.equal(xlsxPreview.json().adapterId, 'nubank-xlsx');
    assert.equal(xlsxPreview.json().rows.length, 2);
    assert.equal(xlsxPreview.json().rows[0].isDuplicate, true);
    assert.equal(xlsxPreview.json().rows[0].duplicateReason, 'IMPORT_HASH');
    assert.equal(xlsxPreview.json().rows[0].selected, false);
    assert.equal(xlsxPreview.json().rows[0].categoryId, food.id);
    assert.equal(xlsxPreview.json().rows[1].isDuplicate, false);
    assert.equal(xlsxPreview.json().rows[1].selected, true);
    assert.deepEqual(xlsxPreview.json().summary, { totalRows: 2, duplicateRows: 1, newRows: 1 });

    const xlsxRow = xlsxPreview.json().rows[1];
    const xlsxCommit = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/commit',
      headers: auth(),
      payload: {
        accountId,
        rows: [
          {
            occurredDateISO: xlsxRow.occurredDateISO,
            description: xlsxRow.description,
            amountCents: xlsxRow.amountCents,
            externalId: xlsxRow.externalId,
            categoryId: food.id,
          },
        ],
      },
    });
    assert.equal(xlsxCommit.statusCode, 201);
    assert.equal(xlsxCommit.json().importedCount, 1);
    assert.equal(xlsxCommit.json().totalAmountCents, -4250);
    assert.equal(await balanceOf(app, accountId), startingBalance + expectedTotal - 4250);
    const afterXlsx = await previewUpload(app, {
      filename: 'extrato-nubank.xlsx',
      buffer: workbook,
      accountId,
    });
    assert.deepEqual(afterXlsx.json().summary, { totalRows: 2, duplicateRows: 2, newRows: 0 });
    assert.ok(afterXlsx.json().rows.every((row: { selected: boolean }) => !row.selected));
    const xlsxRule = await app.inject({
      method: 'POST',
      url: '/api/v1/categorize/suggest',
      headers: auth(),
      payload: { description: 'PADARIA NOVA' },
    });
    assert.equal(xlsxRule.json().source, 'RULE');
    assert.equal(xlsxRule.json().categoryId, food.id);

    const importedSearch = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?search=PADARIA',
      headers: auth(),
    });
    assert.equal(importedSearch.json().entries.length, 1);
    assert.equal(importedSearch.json().entries[0].importHash.length, 64);
    await app.close();
  });

  it('imports every distinct row when Nubank reuses FITIDs across installments', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const user = await repo.getDefaultUser();
    const account = await repo.createAccount({
      workspaceId: 'ws_personal',
      ownerId: user.id,
      name: 'FITID Reuse Test',
      institution: 'Nubank',
      type: 'CHECKING',
      initialBalanceCents: 0,
    });
    const name = 'Nubank_2027-01-11.ofx';
    const preview = await previewUpload(app, {
      filename: name,
      buffer: await fixture(name),
      accountId: account.id,
    });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.json().rows.length, 17);
    assert.equal(new Set(preview.json().rows.map((row: { externalId: string }) => row.externalId)).size, 13);
    assert.equal(preview.json().summary.newRows, 17);
    const rows = preview.json().rows.map((row: Record<string, unknown>) => ({
      occurredDateISO: row.occurredDateISO,
      description: row.description,
      amountCents: row.amountCents,
      externalId: row.externalId,
    }));
    const committed = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/commit',
      headers: auth(),
      payload: { accountId: account.id, rows },
    });
    assert.equal(committed.statusCode, 201);
    assert.equal(committed.json().importedCount, 17);
    assert.equal(new Set(committed.json().entries.map((entry: { importHash: string }) => entry.importHash)).size, 17);
    const second = await previewUpload(app, {
      filename: name,
      buffer: await fixture(name),
      accountId: account.id,
    });
    assert.equal(second.json().summary.duplicateRows, 17);
    assert.equal(second.json().summary.newRows, 0);
    await app.close();
  });

  it('rolls back the whole import when any selected row references an invalid category', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const accountId = 'acc_nubank_cc';
    const food = await categoryByName(app, 'Alimentação');
    const startingBalance = (await balanceOf(app, accountId))!;
    const name = 'NU_872669096_01DEZ2026_20DEZ2026.ofx';
    const preview = await previewUpload(app, {
      filename: name,
      buffer: await fixture(name),
      accountId,
    });
    const rows = preview.json().rows.slice(0, 2).map((row: Record<string, unknown>, index: number) => ({
      occurredDateISO: row.occurredDateISO,
      description: row.description,
      amountCents: row.amountCents,
      externalId: row.externalId,
      categoryId: index === 0 ? food.id : 'cat_missing',
    }));
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/commit',
      headers: auth(),
      payload: { accountId, rows },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().code, 'VALIDATION');
    assert.equal(await balanceOf(app, accountId), startingBalance);
    const ledger = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?search=SUPERMERCADO',
      headers: auth(),
    });
    assert.equal(ledger.json().entries.length, 0);
    await app.close();
  });

  it('accepts every supplied OFX/CSV/PDF layout and maps unrecognized or invalid uploads', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);
    const accountId = 'acc_nubank_cc';
    const cases: [string, number, string][] = [
      ['NU_872669096_01DEZ2026_20DEZ2026.ofx', 66, 'ofx'],
      ['NU_872669096_01DEZ2026_20DEZ2026.csv', 66, 'nubank-xlsx'],
      ['NU_872669096_01DEZ2026_20DEZ2026.pdf', 66, 'nubank-pdf'],
      ['extrato mercado pago.pdf', 37, 'mercado-pago-pdf'],
      ['fatura mercado pago.pdf', 26, 'mercado-pago-pdf'],
      ['Sicredi_Extrato.csv', 3, 'nubank-xlsx'],
      ['Sicredi_Extrato-1.pdf', 3, 'sicredi-pdf'],
      ['fatura sicredi.pdf', 36, 'sicredi-pdf'],
    ];
    for (const [filename, expectedRows, adapterId] of cases) {
      const response = await previewUpload(app, {
        filename,
        buffer: await fixture(filename),
        accountId,
      });
      assert.equal(response.statusCode, 200, `${filename}: ${response.body}`);
      assert.equal(response.json().adapterId, adapterId, filename);
      assert.equal(response.json().rows.length, expectedRows, filename);
      assert.equal(response.json().summary.totalRows, expectedRows, filename);
    }

    const unrelated = await previewUpload(app, {
      filename: 'documento-desconhecido.pdf',
      buffer: buildUnrelatedPdf(),
      accountId,
    });
    assert.equal(unrelated.statusCode, 422, unrelated.body);
    assert.equal(unrelated.json().code, 'UNRECOGNIZED_LAYOUT');
    assert.equal(
      unrelated.json().error,
      'Layout PDF não reconhecido; envie um exemplo anonimizado para adicionar o adaptador'
    );

    const invalidExtension = await previewUpload(app, {
      filename: 'extrato.txt',
      buffer: Buffer.from('not a statement'),
      accountId,
    });
    assert.equal(invalidExtension.statusCode, 400);
    assert.equal(invalidExtension.json().code, 'INVALID_STATEMENT');

    const missingFile = await app.inject({
      method: 'POST',
      url: '/api/v1/imports/preview',
      headers: { ...auth(), 'content-type': 'application/json' },
      payload: {},
    });
    assert.equal(missingFile.statusCode, 400);
    await app.close();
  });
});
