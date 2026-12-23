import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryIfcoinRepository } from '../src/repositories/memory-repo.js';

type TestApp = ReturnType<typeof buildApp>;

function auth(workspaceId = 'ws_personal'): Record<string, string> {
  return { 'x-workspace-id': workspaceId };
}

async function readJson(response: { json: () => unknown }): Promise<any> {
  return response.json();
}

async function createWorkspace(app: TestApp, name: string): Promise<any> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/workspaces',
    payload: { name, currency: 'BRL', isShared: false },
  });
  assert.equal(response.statusCode, 201);
  return response.json();
}

async function createAccount(
  app: TestApp,
  workspaceId: string,
  overrides: Record<string, unknown> = {}
): Promise<any> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/accounts',
    headers: auth(workspaceId),
    payload: {
      name: 'Conta Teste',
      institution: 'Banco Teste',
      type: 'CHECKING',
      initialBalanceCents: 100000,
      ...overrides,
    },
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json();
}

async function categoriesOf(app: TestApp, workspaceId = 'ws_personal'): Promise<any[]> {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/categories',
    headers: auth(workspaceId),
  });
  assert.equal(response.statusCode, 200);
  return response.json();
}

async function categoryByName(app: TestApp, name: string, workspaceId = 'ws_personal'): Promise<any> {
  const category = (await categoriesOf(app, workspaceId)).find((item) => item.name === name);
  assert.ok(category, `missing category ${name} in ${workspaceId}`);
  return category;
}

async function accountBalance(app: TestApp, workspaceId: string, accountId: string): Promise<number> {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/accounts',
    headers: auth(workspaceId),
  });
  assert.equal(response.statusCode, 200);
  const account = response.json().accounts.find((item: { id: string }) => item.id === accountId);
  assert.ok(account, `missing account ${accountId}`);
  return account.currentBalanceCents;
}

function tmpWorkspaceName(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

describe('Part 3 API: monthly budgets', () => {
  it('tracks Planned vs Actual for non-void expenses and is isolated per workspace and month', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const workspace = await createWorkspace(app, tmpWorkspaceName('Budget'));
    const wsId = workspace.id;
    const account = await createAccount(app, wsId, { initialBalanceCents: 500000 });
    const food = await categoryByName(app, 'Alimentação', wsId);
    const renda = await categoryByName(app, 'Renda', wsId);
    const month = '2030-01';

    const initial = await app.inject({
      method: 'GET',
      url: `/api/v1/budgets?month=${month}`,
      headers: auth(wsId),
    });
    assert.equal(initial.statusCode, 200);
    const initialRows = initial.json() as any[];
    assert.equal(initialRows.length, 7, 'seven default EXPENSE categories');
    assert.ok(initialRows.every((row) => row.limitCents === null && row.spentCents === 0));
    assert.ok(initialRows.every((row) => row.remainingCents === null && row.budgetId === null));

    const upserted = await app.inject({
      method: 'PUT',
      url: '/api/v1/budgets',
      headers: auth(wsId),
      payload: { categoryId: food.id, monthKey: month, limitCents: 150000 },
    });
    assert.equal(upserted.statusCode, 200, upserted.body);
    const budget = upserted.json();
    assert.equal(budget.categoryId, food.id);
    assert.equal(budget.categoryName, 'Alimentação');
    assert.equal(budget.limitCents, 150000);
    assert.equal(budget.spentCents, 0);
    assert.equal(budget.remainingCents, 150000);
    assert.ok(budget.budgetId);

    // Log expenses in the same workspace/month: CLEARED + PENDING count, VOID and other months do not.
    const cleared = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: -30000,
        description: 'Mercado',
        categoryId: food.id,
        occurredAt: '2030-01-15',
      },
    });
    assert.equal(cleared.statusCode, 201);
    const pending = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: -10000,
        description: 'Padaria pendente',
        categoryId: food.id,
        occurredAt: '2030-01-20',
        status: 'PENDING',
      },
    });
    assert.equal(pending.statusCode, 201);
    const toVoid = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: -9999,
        description: 'Estorno',
        categoryId: food.id,
        occurredAt: '2030-01-21',
      },
    });
    assert.equal(toVoid.statusCode, 201);
    const voided = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${toVoid.json().entries[0].id}`,
      headers: auth(wsId),
    });
    assert.equal(voided.statusCode, 200);
    const otherMonth = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: -77777,
        description: 'Mercado fevereiro',
        categoryId: food.id,
        occurredAt: '2030-02-01',
      },
    });
    assert.equal(otherMonth.statusCode, 201);
    const income = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: 50000,
        description: 'Bônus',
        categoryId: renda.id,
        occurredAt: '2030-01-25',
      },
    });
    assert.equal(income.statusCode, 201);
    const otherAccountExpense = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        amountCents: -1234,
        description: 'Sem categoria',
        occurredAt: '2030-01-26',
      },
    });
    assert.equal(otherAccountExpense.statusCode, 201);

    const afterExpenses = await app.inject({
      method: 'GET',
      url: `/api/v1/budgets?month=${month}`,
      headers: auth(wsId),
    });
    const foodRow = afterExpenses.json().find((row: any) => row.categoryId === food.id);
    assert.equal(foodRow.spentCents, 40000, 'CLEARED (-30000) + PENDING (-10000) only');
    assert.equal(foodRow.limitCents, 150000);
    assert.equal(foodRow.remainingCents, 110000);

    // Lowering the cap below actual flips remaining to negative (Estourou).
    const lowered = await app.inject({
      method: 'PUT',
      url: '/api/v1/budgets',
      headers: auth(wsId),
      payload: { categoryId: food.id, monthKey: month, limitCents: 35000 },
    });
    assert.equal(lowered.statusCode, 200);
    assert.equal(lowered.json().budgetId, budget.budgetId, 'upsert keeps the same budget row');
    assert.equal(lowered.json().remainingCents, -5000);

    // Seed a second budget for the copy test (Lazer).
    const leisure = await categoryByName(app, 'Lazer', wsId);
    const leisureBudget = await app.inject({
      method: 'PUT',
      url: '/api/v1/budgets',
      headers: auth(wsId),
      payload: { categoryId: leisure.id, monthKey: month, limitCents: 20000 },
    });
    assert.equal(leisureBudget.statusCode, 200);

    // Copying from an empty previous month is graceful.
    const copyFromEmpty = await app.inject({
      method: 'POST',
      url: '/api/v1/budgets/copy-previous',
      headers: auth(wsId),
      payload: { monthKey: '2029-12' },
    });
    assert.equal(copyFromEmpty.statusCode, 200);
    assert.deepEqual(copyFromEmpty.json(), {
      monthKey: '2029-12',
      sourceMonthKey: '2029-11',
      copiedCount: 0,
    });

    // Copy 2030-01 -> 2030-02.
    const copied = await app.inject({
      method: 'POST',
      url: '/api/v1/budgets/copy-previous',
      headers: auth(wsId),
      payload: { monthKey: '2030-02' },
    });
    assert.equal(copied.statusCode, 200);
    assert.deepEqual(copied.json(), {
      monthKey: '2030-02',
      sourceMonthKey: '2030-01',
      copiedCount: 2,
    });
    const febBudgets = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-02',
      headers: auth(wsId),
    });
    const febFood = febBudgets.json().find((row: any) => row.categoryId === food.id);
    const febLeisure = febBudgets.json().find((row: any) => row.categoryId === leisure.id);
    assert.equal(febFood.limitCents, 35000);
    assert.equal(febFood.spentCents, 77777);
    assert.equal(febFood.remainingCents, 35000 - 77777);
    assert.equal(febLeisure.limitCents, 20000);
    assert.notEqual(febFood.budgetId, budget.budgetId, 'copied budgets are new rows in the target month');

    // Non-overwrite copy leaves existing target budgets untouched.
    const changed = await app.inject({
      method: 'PUT',
      url: '/api/v1/budgets',
      headers: auth(wsId),
      payload: { categoryId: food.id, monthKey: '2030-02', limitCents: 50000 },
    });
    assert.equal(changed.statusCode, 200);
    const noOverwrite = await app.inject({
      method: 'POST',
      url: '/api/v1/budgets/copy-previous',
      headers: auth(wsId),
      payload: { monthKey: '2030-02' },
    });
    assert.equal(noOverwrite.statusCode, 200);
    assert.equal(noOverwrite.json().copiedCount, 0);
    const stillChanged = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-02',
      headers: auth(wsId),
    });
    assert.equal(stillChanged.json().find((row: any) => row.categoryId === food.id).limitCents, 50000);

    // Overwrite copy restores the source limits.
    const overwrite = await app.inject({
      method: 'POST',
      url: '/api/v1/budgets/copy-previous',
      headers: auth(wsId),
      payload: { monthKey: '2030-02', overwrite: true },
    });
    assert.equal(overwrite.statusCode, 200);
    assert.equal(overwrite.json().copiedCount, 2);
    const restored = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-02',
      headers: auth(wsId),
    });
    assert.equal(restored.json().find((row: any) => row.categoryId === food.id).limitCents, 35000);

    // Workspace isolation: the seeded Personal workspace never sees the test workspace budgets.
    const personalJan = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-01',
    });
    assert.equal(personalJan.statusCode, 400, 'missing workspace header');
    const personalBudgets = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-01',
      headers: auth('ws_personal'),
    });
    assert.equal(personalBudgets.statusCode, 200);
    assert.ok(
      personalBudgets.json().every((row: any) => row.budgetId === null && row.limitCents === null),
      'month 2030-01 has no seeded personal budgets'
    );
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-01',
      headers: auth('ws_does_not_exist'),
    });
    assert.equal(forbidden.statusCode, 403);
    const hidden = await app.inject({
      method: 'GET',
      url: `/api/v1/budgets?month=${month}`,
      headers: auth('ws_apartamento'),
    });
    assert.equal(hidden.statusCode, 200);
    assert.ok(hidden.json().every((row: any) => row.categoryId !== food.id));

    // Validation failures.
    for (const payload of [
      { categoryId: food.id, monthKey: '2030-13', limitCents: 100 },
      { categoryId: food.id, monthKey: '2030-01', limitCents: -1 },
      { categoryId: food.id, monthKey: '2030-01', limitCents: 10.5 },
      { categoryId: renda.id, monthKey: '2030-01', limitCents: 100 },
      { categoryId: 'cat_missing', monthKey: '2030-01', limitCents: 100 },
      { categoryId: food.id, monthKey: '2030-01' },
    ]) {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/budgets',
        headers: auth(wsId),
        payload,
      });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }
    const badMonthGet = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-1',
      headers: auth(wsId),
    });
    assert.equal(badMonthGet.statusCode, 400);
    const crossWorkspaceBudget = await app.inject({
      method: 'PUT',
      url: '/api/v1/budgets',
      headers: auth('ws_personal'),
      payload: { categoryId: food.id, monthKey: month, limitCents: 100 },
    });
    assert.equal(crossWorkspaceBudget.statusCode, 400, 'category must belong to the active workspace');
    await app.close();
  });

  it('returns a category budget status for the current month when month is omitted', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const response = await app.inject({ method: 'GET', url: '/api/v1/budgets', headers: auth() });
    assert.equal(response.statusCode, 200);
    const rows = response.json() as any[];
    assert.equal(rows.length, 7);
    const currentMonth = new Date().toISOString().slice(0, 7);
    assert.ok(rows.every((row) => row.monthKey === currentMonth));
    // The in-memory demo seeds Alimentação, Lazer and Transporte budgets for the current month.
    const food = rows.find((row) => row.categoryName === 'Alimentação');
    assert.equal(food.limitCents, 150000);
    assert.equal(food.spentCents, 0);
    await app.close();
  });
});

describe('Part 3 API: recurring rules', () => {
  it('creates rules, posts real ledger entries atomically, clamps due days, and tracks paid status per month', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const workspace = await createWorkspace(app, tmpWorkspaceName('Recurring'));
    const wsId = workspace.id;
    const account = await createAccount(app, wsId, { initialBalanceCents: 100000 });
    const food = await categoryByName(app, 'Alimentação', wsId);
    const renda = await categoryByName(app, 'Renda', wsId);

    const rent = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        categoryId: food.id,
        name: 'Aluguel',
        kind: 'EXPENSE',
        amountCents: 180000,
        dueDay: 31,
      },
    });
    assert.equal(rent.statusCode, 201, rent.body);
    const rentRule = rent.json();
    assert.equal(rentRule.name, 'Aluguel');
    assert.equal(rentRule.kind, 'EXPENSE');
    assert.equal(rentRule.amountCents, 180000);
    assert.equal(rentRule.dueDay, 31);
    assert.equal(rentRule.isActive, true);
    assert.equal(rentRule.accountId, account.id);
    assert.equal(rentRule.accountName, 'Conta Teste');
    assert.equal(rentRule.categoryId, food.id);
    assert.equal(rentRule.categoryName, 'Alimentação');

    const salary = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        categoryId: renda.id,
        name: 'Salário',
        kind: 'INCOME',
        amountCents: 500000,
        dueDay: 5,
      },
    });
    assert.equal(salary.statusCode, 201, salary.body);
    const salaryRule = salary.json();

    const febList = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-02',
      headers: auth(wsId),
    });
    assert.equal(febList.statusCode, 200);
    const febRules = febList.json() as any[];
    assert.equal(febRules.length, 2);
    assert.deepEqual(
      febRules.map((rule) => rule.name),
      ['Salário', 'Aluguel'],
      'ordered by due day'
    );
    assert.ok(febRules.every((rule) => rule.paid === false && rule.paidEntryId === null));
    assert.equal(febRules[0].dueDate, '2030-02-05');
    assert.equal(febRules[1].dueDate, '2030-02-28', 'dueDay 31 is clamped to February 28');
    assert.equal(febRules.every((rule) => rule.monthKey === '2030-02'), true);

    const janMonth = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-01',
      headers: auth(wsId),
    });
    assert.equal(janMonth.json().find((rule: any) => rule.id === rentRule.id).dueDate, '2030-01-31');
    const feb2032 = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2032-02',
      headers: auth(wsId),
    });
    assert.equal(
      feb2032.json().find((rule: any) => rule.id === rentRule.id).dueDate,
      '2032-02-29',
      'leap year February keeps day 29'
    );

    // Pay rent for February: real ledger entry + balance change.
    const paid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-02' },
    });
    assert.equal(paid.statusCode, 201, paid.body);
    const paidBody = paid.json();
    assert.equal(paidBody.entry.type, 'EXPENSE');
    assert.equal(paidBody.entry.amountCents, -180000);
    assert.equal(paidBody.entry.description, 'Aluguel');
    assert.equal(paidBody.entry.status, 'CLEARED');
    assert.equal(paidBody.entry.occurredAt, '2030-02-28T12:00:00.000Z');
    assert.equal(paidBody.entry.accountId, account.id);
    assert.equal(paidBody.entry.categoryId, food.id);
    assert.equal(paidBody.entry.recurringRuleId, rentRule.id);
    assert.equal(paidBody.entry.recurringMonth, '2030-02');
    assert.equal(paidBody.entry.installmentPlanId, null);
    assert.equal(paidBody.rule.paid, true);
    assert.equal(paidBody.rule.paidEntryId, paidBody.entry.id);
    assert.equal(await accountBalance(app, wsId, account.id), 100000 - 180000);

    const afterPay = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-02',
      headers: auth(wsId),
    });
    const paidRent = afterPay.json().find((rule: any) => rule.id === rentRule.id);
    const unpaidSalary = afterPay.json().find((rule: any) => rule.id === salaryRule.id);
    assert.equal(paidRent.paid, true);
    assert.equal(paidRent.paidEntryId, paidBody.entry.id);
    assert.equal(unpaidSalary.paid, false);
    assert.equal(afterPay.json().find((rule: any) => rule.id === rentRule.id).dueDate, '2030-02-28');

    // Month isolation: the same rule is still pending in March.
    const marchList = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-03',
      headers: auth(wsId),
    });
    assert.equal(marchList.json().find((rule: any) => rule.id === rentRule.id).paid, false);

    // Budgets reflect the posted recurring expense in February.
    const febBudgets = await app.inject({
      method: 'GET',
      url: '/api/v1/budgets?month=2030-02',
      headers: auth(wsId),
    });
    assert.equal(febBudgets.json().find((row: any) => row.categoryId === food.id).spentCents, 180000);

    // Double payment is rejected with 409 and does not touch the balance again.
    const duplicate = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-02' },
    });
    assert.equal(duplicate.statusCode, 409);
    assert.equal(duplicate.json().code, 'CONFLICT');
    assert.equal(await accountBalance(app, wsId, account.id), -80000);

    // Income rule posts a positive entry.
    const salaryPaid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${salaryRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-02' },
    });
    assert.equal(salaryPaid.statusCode, 201);
    assert.equal(salaryPaid.json().entry.type, 'INCOME');
    assert.equal(salaryPaid.json().entry.amountCents, 500000);
    assert.equal(salaryPaid.json().entry.occurredAt, '2030-02-05T12:00:00.000Z');
    assert.equal(await accountBalance(app, wsId, account.id), 420000);

    // Paying the same rule for another month is independent.
    const marchPaid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-03' },
    });
    assert.equal(marchPaid.statusCode, 201);
    assert.equal(marchPaid.json().entry.occurredAt, '2030-03-31T12:00:00.000Z');
    assert.equal(await accountBalance(app, wsId, account.id), 240000);

    // Voiding the posted ledger entry flips the month back to pending and refunds the balance.
    const marchEntryId = marchPaid.json().entry.id;
    const voided = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${marchEntryId}`,
      headers: auth(wsId),
    });
    assert.equal(voided.statusCode, 200);
    assert.equal(await accountBalance(app, wsId, account.id), 420000);
    const marchAfterVoid = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-03',
      headers: auth(wsId),
    });
    assert.equal(marchAfterVoid.json().find((rule: any) => rule.id === rentRule.id).paid, false);
    assert.equal(marchAfterVoid.json().find((rule: any) => rule.id === rentRule.id).paidEntryId, null);

    // A voided posting does not block a fresh payment for the same month.
    const repaid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-03' },
    });
    assert.equal(repaid.statusCode, 201, repaid.body);
    assert.notEqual(repaid.json().entry.id, marchEntryId);
    assert.equal(await accountBalance(app, wsId, account.id), 240000);

    // Update rule fields.
    const updated = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth(wsId),
      payload: { name: 'Aluguel novo', amountCents: 190000, dueDay: 15, isActive: false },
    });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().name, 'Aluguel novo');
    assert.equal(updated.json().amountCents, 190000);
    assert.equal(updated.json().dueDay, 15);
    assert.equal(updated.json().isActive, false);

    const aprilList = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-04',
      headers: auth(wsId),
    });
    const inactiveRent = aprilList.json().find((rule: any) => rule.id === rentRule.id);
    assert.equal(inactiveRent.isActive, false);
    assert.equal(inactiveRent.dueDate, '2030-04-15');
    assert.equal(inactiveRent.paid, false);

    const payInactive = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-04' },
    });
    assert.equal(payInactive.statusCode, 400);

    const reactivated = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth(wsId),
      payload: { isActive: true },
    });
    assert.equal(reactivated.statusCode, 200);
    const aprilPaid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-04' },
    });
    assert.equal(aprilPaid.statusCode, 201);
    assert.equal(aprilPaid.json().entry.amountCents, -190000);
    assert.equal(aprilPaid.json().entry.occurredAt, '2030-04-15T12:00:00.000Z');

    // Clearing the category is supported; the next payment has no category.
    const clearedCategory = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth(wsId),
      payload: { categoryId: null },
    });
    assert.equal(clearedCategory.statusCode, 200);
    assert.equal(clearedCategory.json().categoryId, null);
    assert.equal(clearedCategory.json().categoryName, null);
    const mayPaid = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-05' },
    });
    assert.equal(mayPaid.statusCode, 201);
    assert.equal(mayPaid.json().entry.categoryId, null);
    assert.equal(mayPaid.json().entry.amountCents, -190000);

    // Workspace isolation: personal workspace lists only its seeded rules.
    const personal = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-02',
      headers: auth('ws_personal'),
    });
    assert.equal(personal.statusCode, 200);
    assert.ok(personal.json().length > 0);
    assert.ok(personal.json().every((rule: any) => rule.workspaceId === 'ws_personal'));
    const crossWorkspacePay = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth('ws_personal'),
      payload: { monthKey: '2030-06' },
    });
    assert.equal(crossWorkspacePay.statusCode, 404);
    const crossWorkspaceUpdate = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth('ws_apartamento'),
      payload: { name: 'Hack' },
    });
    assert.equal(crossWorkspaceUpdate.statusCode, 404);

    // Delete removes the rule but preserves posted ledger history.
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth(wsId),
    });
    assert.equal(deleted.statusCode, 204);
    const deletedAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/recurring/${rentRule.id}`,
      headers: auth(wsId),
    });
    assert.equal(deletedAgain.statusCode, 404);
    const listAfterDelete = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-02',
      headers: auth(wsId),
    });
    assert.deepEqual(
      listAfterDelete.json().map((rule: any) => rule.id),
      [salaryRule.id]
    );
    const history = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?month=2030-02',
      headers: auth(wsId),
    });
    const historical = history.json().entries.find(
      (entry: any) => entry.id === paidBody.entry.id
    );
    assert.ok(historical, 'posted ledger entry survives rule deletion');
    assert.equal(historical.recurringRuleId, null);
    assert.equal(historical.amountCents, -180000);
    const payDeleted = await app.inject({
      method: 'POST',
      url: `/api/v1/recurring/${rentRule.id}/pay`,
      headers: auth(wsId),
      payload: { monthKey: '2030-07' },
    });
    assert.equal(payDeleted.statusCode, 404);
    await app.close();
  });

  it('validates recurring payloads and rejects payments of unknown rules or bad months', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const workspace = await createWorkspace(app, tmpWorkspaceName('RecurringValidation'));
    const wsId = workspace.id;
    const account = await createAccount(app, wsId);
    const personalFood = await categoryByName(app, 'Alimentação', 'ws_personal');

    const badPayloads = [
      { accountId: account.id, name: 'X', amountCents: 0, dueDay: 1 },
      { accountId: account.id, name: 'X', amountCents: -100, dueDay: 1 },
      { accountId: account.id, name: 'X', amountCents: 100, dueDay: 0 },
      { accountId: account.id, name: 'X', amountCents: 100, dueDay: 32 },
      { accountId: account.id, name: 'X', amountCents: 100, dueDay: 1, kind: 'TRANSFER' },
      { accountId: account.id, name: '   ', amountCents: 100, dueDay: 1 },
      { accountId: account.id, name: 'X', amountCents: 100, dueDay: 1, isActive: 'yes' },
      { accountId: account.id, name: 'X', amountCents: 10.5, dueDay: 1 },
    ];
    for (const payload of badPayloads) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/recurring',
        headers: auth(wsId),
        payload,
      });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }

    const crossWorkspaceAccount = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(wsId),
      payload: { accountId: 'acc_nubank_cc', name: 'X', amountCents: 100, dueDay: 1 },
    });
    assert.equal(crossWorkspaceAccount.statusCode, 404, 'account must be visible/writable in active workspace');

    const crossWorkspaceCategory = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(wsId),
      payload: {
        accountId: account.id,
        categoryId: personalFood.id,
        name: 'X',
        amountCents: 100,
        dueDay: 1,
      },
    });
    assert.equal(crossWorkspaceCategory.statusCode, 400, 'category must belong to active workspace');

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(wsId),
      payload: { accountId: account.id, name: 'Válida', amountCents: 100, dueDay: 10 },
    });
    assert.equal(created.statusCode, 201);
    const rule = created.json();

    for (const payload of [
      { monthKey: '2030-13' },
      { monthKey: '2030-1' },
      { monthKey: '' },
      {},
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/recurring/${rule.id}/pay`,
        headers: auth(wsId),
        payload,
      });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }

    const updateEmpty = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rule.id}`,
      headers: auth(wsId),
      payload: {},
    });
    assert.equal(updateEmpty.statusCode, 400);
    const updateBadAmount = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${rule.id}`,
      headers: auth(wsId),
      payload: { amountCents: -5 },
    });
    assert.equal(updateBadAmount.statusCode, 400);
    const updateUnknown = await app.inject({
      method: 'PUT',
      url: '/api/v1/recurring/rec_missing',
      headers: auth(wsId),
      payload: { name: 'Novo' },
    });
    assert.equal(updateUnknown.statusCode, 404);
    const payUnknown = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring/rec_missing/pay',
      headers: auth(wsId),
      payload: { monthKey: '2030-01' },
    });
    assert.equal(payUnknown.statusCode, 404);
    const missingHeader = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-01',
    });
    assert.equal(missingHeader.statusCode, 400);
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-01',
      headers: auth('ws_unknown'),
    });
    assert.equal(forbidden.statusCode, 403);
    const badMonthFilter = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2030-00',
      headers: auth(wsId),
    });
    assert.equal(badMonthFilter.statusCode, 400);
    await app.close();
  });
});

describe('Part 3 API: projection context and scenarios', () => {
  it('aggregates liquid cash minus card debt, active recurring rules, and Part 2 installments by month', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));

    // Personal demo seed: CHECKING 842000 + SAVINGS 1000000 + CASH 42000 - card debt 215000.
    const initial = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.equal(initial.statusCode, 200);
    assert.deepEqual(initial.json(), {
      startingCashCents: 1669000,
      recurringEarningsCents: 500000,
      recurringSpendingCents: 180000 + 12990 + 5590,
      scheduledInstallmentsByMonth: {},
    });

    const food = await categoryByName(app, 'Alimentação');

    // Part 2 installment plan on the credit card (closing day 25): 3 x 10000 starting Jan 2031.
    const installment = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: 'acc_nubank_uv',
        amountCents: -30000,
        description: 'Notebook parcelado',
        categoryId: food.id,
        occurredAt: '2031-01-10',
        installmentCount: 3,
      },
    });
    assert.equal(installment.statusCode, 201, installment.body);
    const entries = installment.json().entries as any[];
    assert.deepEqual(
      entries.map((entry) => entry.occurredAt.slice(0, 7)),
      ['2031-01', '2031-02', '2031-03']
    );

    const withInstallments = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.equal(withInstallments.statusCode, 200);
    assert.deepEqual(withInstallments.json().scheduledInstallmentsByMonth, {
      '2031-01': 10000,
      '2031-02': 10000,
      '2031-03': 10000,
    });
    // Card balance dropped another 30000 -> starting cash drops by 30000 too.
    assert.equal(withInstallments.json().startingCashCents, 1669000 - 30000);
    assert.equal(withInstallments.json().recurringEarningsCents, 500000);
    assert.equal(withInstallments.json().recurringSpendingCents, 198580);

    // Regular (non-installment) expenses and incomes never appear as scheduled installments.
    const regular = await app.inject({
      method: 'POST',
      url: '/api/v1/ledger',
      headers: auth(),
      payload: {
        accountId: 'acc_nubank_cc',
        amountCents: -5555,
        description: 'Mercado avulso',
        categoryId: food.id,
        occurredAt: '2031-01-15',
      },
    });
    assert.equal(regular.statusCode, 201);
    const regularAfter = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.deepEqual(regularAfter.json().scheduledInstallmentsByMonth, {
      '2031-01': 10000,
      '2031-02': 10000,
      '2031-03': 10000,
    });
    assert.equal(regularAfter.json().startingCashCents, 1669000 - 30000 - 5555);

    // Voiding one installment removes just that month from the schedule and refunds its balance.
    const voided = await app.inject({
      method: 'DELETE',
      url: `/api/v1/ledger/${entries[1].id}`,
      headers: auth(),
    });
    assert.equal(voided.statusCode, 200);
    const afterVoid = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.deepEqual(afterVoid.json().scheduledInstallmentsByMonth, {
      '2031-01': 10000,
      '2031-03': 10000,
    });
    assert.equal(afterVoid.json().startingCashCents, 1669000 - 30000 - 5555 + 10000);

    // Recurring rules: inactive ones are excluded, new active ones are included.
    const seededRules = await app.inject({
      method: 'GET',
      url: '/api/v1/recurring?month=2031-01',
      headers: auth(),
    });
    const internet = seededRules.json().find((rule: any) => rule.name === 'Internet Fibra');
    assert.ok(internet);
    const deactivated = await app.inject({
      method: 'PUT',
      url: `/api/v1/recurring/${internet.id}`,
      headers: auth(),
      payload: { isActive: false },
    });
    assert.equal(deactivated.statusCode, 200);
    const afterDeactivate = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.equal(afterDeactivate.json().recurringSpendingCents, 198580 - 12990);

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(),
      payload: {
        accountId: 'acc_nubank_cc',
        name: 'Academia nova',
        kind: 'EXPENSE',
        amountCents: 9900,
        dueDay: 12,
      },
    });
    assert.equal(created.statusCode, 201);
    const afterCreate = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.equal(afterCreate.json().recurringSpendingCents, 198580 - 12990 + 9900);

    const createdIncome = await app.inject({
      method: 'POST',
      url: '/api/v1/recurring',
      headers: auth(),
      payload: {
        accountId: 'acc_nubank_cc',
        name: 'Freela',
        kind: 'INCOME',
        amountCents: 25000,
        dueDay: 25,
      },
    });
    assert.equal(createdIncome.statusCode, 201);
    const afterIncome = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth(),
    });
    assert.equal(afterIncome.json().recurringEarningsCents, 525000);

    // Workspace isolation: Apartamento sees only its delegated savings account and its own rules.
    const apart = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth('ws_apartamento'),
    });
    assert.equal(apart.statusCode, 200);
    assert.deepEqual(apart.json(), {
      startingCashCents: 1000000,
      recurringEarningsCents: 0,
      recurringSpendingCents: 0,
      scheduledInstallmentsByMonth: {},
    });

    const missingHeader = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
    });
    assert.equal(missingHeader.statusCode, 400);
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/context',
      headers: auth('ws_unknown'),
    });
    assert.equal(forbidden.statusCode, 403);
    await app.close();
  });

  it('creates, upserts, updates, lists and deletes named scenarios per workspace', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const workspace = await createWorkspace(app, tmpWorkspaceName('Scenarios'));
    const wsId = workspace.id;

    const empty = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
    });
    assert.equal(empty.statusCode, 200);
    assert.deepEqual(empty.json(), []);

    // A freshly created workspace can persist a full scenario.
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
      payload: {
        name: 'Gasto +400/mês',
        syncAccounts: false,
        startingCashCents: 5000000,
        monthlyEarningsCents: 50000,
        monthlySpendingCents: 200000,
        earningsDeltaCents: 0,
        spendingDeltaCents: 40000,
        oneTimeShockCents: 0,
        shockMonth: null,
        overrides: {},
      },
    });
    assert.equal(created.statusCode, 201, created.body);
    const spendScenario = created.json();
    assert.ok(spendScenario.id);
    assert.equal(spendScenario.name, 'Gasto +400/mês');
    assert.equal(spendScenario.syncAccounts, false);
    assert.equal(spendScenario.startingCashCents, 5000000);
    assert.equal(spendScenario.monthlyEarningsCents, 50000);
    assert.equal(spendScenario.monthlySpendingCents, 200000);
    assert.equal(spendScenario.spendingDeltaCents, 40000);
    assert.equal(spendScenario.shockMonth, null);
    assert.deepEqual(spendScenario.overrides, {});
    assert.ok(spendScenario.createdAt);
    assert.ok(spendScenario.updatedAt);

    // Defaults are applied when optional fields are omitted.
    const minimal = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
      payload: { name: 'Mínimo' },
    });
    assert.equal(minimal.statusCode, 201, minimal.body);
    const minimalScenario = minimal.json();
    assert.equal(minimalScenario.syncAccounts, true);
    assert.equal(minimalScenario.startingCashCents, 0);
    assert.equal(minimalScenario.monthlyEarningsCents, 0);
    assert.equal(minimalScenario.monthlySpendingCents, 0);
    assert.equal(minimalScenario.earningsDeltaCents, 0);
    assert.equal(minimalScenario.spendingDeltaCents, 0);
    assert.equal(minimalScenario.oneTimeShockCents, 0);
    assert.equal(minimalScenario.shockMonth, null);
    assert.deepEqual(minimalScenario.overrides, {});

    // Overrides persist as JSON round-trip with month keys.
    const car = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
      payload: {
        name: 'Comprar Carro',
        oneTimeShockCents: 5000000,
        shockMonth: '2031-06',
        overrides: {
          '2031-06': { simulationDeltaCents: 5000000 },
          '2031-07': { plannedSpendCents: 12345, earningsCents: 6789 },
        },
      },
    });
    assert.equal(car.statusCode, 201, car.body);
    const carScenario = car.json();
    assert.equal(carScenario.shockMonth, '2031-06');
    assert.equal(carScenario.oneTimeShockCents, 5000000);
    assert.deepEqual(carScenario.overrides, {
      '2031-06': { simulationDeltaCents: 5000000 },
      '2031-07': { plannedSpendCents: 12345, earningsCents: 6789 },
    });

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
    });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json().length, 3);
    const listedCar = listed.json().find((item: any) => item.id === carScenario.id);
    assert.deepEqual(listedCar.overrides, carScenario.overrides);
    assert.notEqual(listedCar.overrides, carScenario.overrides, 'DTO overrides are defensive copies');

    // POST with an existing name upserts (same id, no duplicate).
    const upserted = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
      payload: { name: 'Gasto +400/mês', spendingDeltaCents: 60000 },
    });
    assert.equal(upserted.statusCode, 201);
    assert.equal(upserted.json().id, spendScenario.id);
    assert.equal(upserted.json().spendingDeltaCents, 60000);
    assert.equal(upserted.json().startingCashCents, 5000000, 'omitted fields stay intact on upsert');
    assert.equal(upserted.json().syncAccounts, false);
    const afterUpsert = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
    });
    assert.equal(afterUpsert.json().length, 3);

    // PUT updates fields including nested overrides.
    const updated = await app.inject({
      method: 'PUT',
      url: `/api/v1/projection/scenarios/${spendScenario.id}`,
      headers: auth(wsId),
      payload: {
        name: 'Gasto +600/mês',
        overrides: { '2031-01': { earningsCents: 999 } },
        shockMonth: '2031-03',
      },
    });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.equal(updated.json().name, 'Gasto +600/mês');
    assert.equal(updated.json().spendingDeltaCents, 60000);
    assert.equal(updated.json().shockMonth, '2031-03');
    assert.deepEqual(updated.json().overrides, { '2031-01': { earningsCents: 999 } });

    // Renaming onto another scenario name conflicts.
    const conflict = await app.inject({
      method: 'PUT',
      url: `/api/v1/projection/scenarios/${spendScenario.id}`,
      headers: auth(wsId),
      payload: { name: 'Comprar Carro' },
    });
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().code, 'CONFLICT');

    // Workspace isolation: Personal only sees its own seeded baseline.
    const personal = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth('ws_personal'),
    });
    assert.equal(personal.statusCode, 200);
    assert.ok(personal.json().every((item: any) => item.workspaceId === 'ws_personal'));
    assert.equal(personal.json().some((item: any) => item.id === carScenario.id), false);
    assert.ok(personal.json().some((item: any) => item.name === 'Cenário Base'));
    const crossUpdate = await app.inject({
      method: 'PUT',
      url: `/api/v1/projection/scenarios/${carScenario.id}`,
      headers: auth('ws_personal'),
      payload: { name: 'Hack' },
    });
    assert.equal(crossUpdate.statusCode, 404);
    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projection/scenarios/${carScenario.id}`,
      headers: auth('ws_personal'),
    });
    assert.equal(crossDelete.statusCode, 404);

    // Delete works and is scoped to the workspace.
    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projection/scenarios/${carScenario.id}`,
      headers: auth(wsId),
    });
    assert.equal(deleted.statusCode, 204);
    const deletedAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projection/scenarios/${carScenario.id}`,
      headers: auth(wsId),
    });
    assert.equal(deletedAgain.statusCode, 404);
    const finalList = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
    });
    assert.equal(finalList.json().length, 2);
    assert.equal(finalList.json().some((item: any) => item.id === carScenario.id), false);

    const updateMissing = await app.inject({
      method: 'PUT',
      url: '/api/v1/projection/scenarios/scn_missing',
      headers: auth(wsId),
      payload: { name: 'Nada' },
    });
    assert.equal(updateMissing.statusCode, 404);
    assert.equal(minimalScenario.id !== spendScenario.id, true);

    await app.close();
  });

  it('validates scenario payloads, months, overrides and workspace access', async () => {
    const app = buildApp(new MemoryIfcoinRepository(true));
    const workspace = await createWorkspace(app, tmpWorkspaceName('ScenarioValidation'));
    const wsId = workspace.id;

    const badPayloads = [
      { name: '   ' },
      {},
      { name: 'X', overrides: { '2031-13': { earningsCents: 1 } } },
      { name: 'X', overrides: { '2031-01': { earningsCents: 10.5 } } },
      { name: 'X', overrides: { '2031-01': { earningsCents: '10' } } },
      { name: 'X', overrides: { '2031-01': { unknownField: 10 } } },
      { name: 'X', shockMonth: '2031-1' },
      { name: 'X', startingCashCents: 1.5 },
      { name: 'X', syncAccounts: 'false' },
      { name: 'X', overrides: [] },
    ];
    for (const payload of badPayloads) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/projection/scenarios',
        headers: auth(wsId),
        payload,
      });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }

    const onlyName = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth(wsId),
      payload: { name: 'Base' },
    });
    assert.equal(onlyName.statusCode, 201);
    const scenarioId = onlyName.json().id;

    const badUpdates: Record<string, unknown>[] = [
      {},
      { name: '' },
      { shockMonth: 'bad' },
      { overrides: { '2031-00': { startCents: 1 } } },
      { overrides: { '2031-01': { startCents: 1.2 } } },
      { startingCashCents: 10.2 },
    ];
    for (const payload of badUpdates) {
      const response = await app.inject({
        method: 'PUT',
        url: `/api/v1/projection/scenarios/${scenarioId}`,
        headers: auth(wsId),
        payload,
      });
      assert.equal(response.statusCode, 400, JSON.stringify(payload));
    }

    const missingHeader = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
    });
    assert.equal(missingHeader.statusCode, 400);
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/projection/scenarios',
      headers: auth('ws_unknown'),
    });
    assert.equal(forbidden.statusCode, 403);
    const postForbidden = await app.inject({
      method: 'POST',
      url: '/api/v1/projection/scenarios',
      headers: auth('ws_unknown'),
      payload: { name: 'Nope' },
    });
    assert.equal(postForbidden.statusCode, 403);
    await app.close();
  });
});
