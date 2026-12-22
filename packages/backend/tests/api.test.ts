import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryIfcoinRepository } from '../src/repositories/memory-repo.js';

describe('ifcoin API integration', () => {
  it('isolates workspaces and supports Option A cross-workspace account delegation', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);

    // Personal workspace sees all 5 seeded accounts
    const personalRes = await app.inject({
      method: 'GET',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_personal' },
    });
    assert.equal(personalRes.statusCode, 200);
    const personalBody = personalRes.json();
    assert.equal(personalBody.accounts.length, 5);

    // Apartamento workspace only sees the delegated "Nubank Caixinha Apartamento"
    const aptRes = await app.inject({
      method: 'GET',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_apartamento' },
    });
    assert.equal(aptRes.statusCode, 200);
    const aptBody = aptRes.json();
    assert.equal(aptBody.accounts.length, 1);
    assert.equal(aptBody.accounts[0].name, 'Nubank Caixinha Apartamento');
    assert.equal(aptBody.accounts[0].isDelegated, true);

    // Venture workspace has 0 accounts initially
    const ventureRes = await app.inject({
      method: 'GET',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_venture' },
    });
    assert.equal(ventureRes.statusCode, 200);
    assert.equal(ventureRes.json().accounts.length, 0);

    await app.close();
  });

  it('creates an account with an immutable OPENING_BALANCE ledger entry', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_venture' },
      payload: {
        name: 'Inter PJ',
        institution: 'Inter',
        type: 'CHECKING',
        initialBalanceCents: 500000,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const acc = createRes.json();
    assert.equal(acc.currentBalanceCents, 500000);

    const ledgerRes = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger',
      headers: { 'x-workspace-id': 'ws_venture' },
    });
    assert.equal(ledgerRes.statusCode, 200);
    const entries = ledgerRes.json().entries;
    assert.equal(entries.length, 1);
    assert.equal(entries[0].type, 'OPENING_BALANCE');
    assert.equal(entries[0].amountCents, 500000);

    await app.close();
  });

  it('supports Hunt Mode flag and 1-click RECONCILIATION_ADJUSTMENT audit entry', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);

    // Create account with R$ 1.500,00
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_personal' },
      payload: {
        name: 'Itaú Teste',
        institution: 'Itaú',
        type: 'CHECKING',
        initialBalanceCents: 150000,
      },
    });
    const accId = createRes.json().id;

    // Hunt mode: actual bank balance is R$ 1.420,50 -> diff -7950 without mutating balance
    const huntRes = await app.inject({
      method: 'POST',
      url: `/api/v1/accounts/${accId}/reconcile-check`,
      headers: { 'x-workspace-id': 'ws_personal' },
      payload: { actualCents: 142050, createAdjustment: false },
    });
    assert.equal(huntRes.statusCode, 200);
    const huntBody = huntRes.json();
    assert.equal(huntBody.diffCents, -7950);
    assert.equal(huntBody.adjustmentEntryId, null);
    assert.equal(huntBody.account.currentBalanceCents, 150000);
    assert.equal(huntBody.account.lastCheckedCents, 142050);

    // Adjustment mode: creates RECONCILIATION_ADJUSTMENT entry and aligns balance
    const adjustRes = await app.inject({
      method: 'POST',
      url: `/api/v1/accounts/${accId}/reconcile-check`,
      headers: { 'x-workspace-id': 'ws_personal' },
      payload: { actualCents: 142050, createAdjustment: true, note: 'Taxa não lançada' },
    });
    assert.equal(adjustRes.statusCode, 200);
    const adjustBody = adjustRes.json();
    assert.equal(adjustBody.diffCents, 0);
    assert.ok(adjustBody.adjustmentEntryId);
    assert.equal(adjustBody.account.currentBalanceCents, 142050);

    await app.close();
  });

  it('soft-archives accounts instead of hard-deleting', async () => {
    const repo = new MemoryIfcoinRepository(true);
    const app = buildApp(repo);

    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/accounts/acc_carteira',
      headers: { 'x-workspace-id': 'ws_personal' },
    });
    assert.equal(delRes.statusCode, 204);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/accounts',
      headers: { 'x-workspace-id': 'ws_personal' },
    });
    assert.equal(listRes.json().accounts.length, 4);

    await app.close();
  });
});
