import crypto from 'node:crypto';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import {
  accountDelegations,
  accounts,
  envelopes,
  ledgerEntries,
  users,
  workspaceMembers,
  workspaces,
} from '../db/schema.js';
import {
  assertSafeCents,
  computeReconciliationDiff,
  validateInitialBalance,
} from '../domain/finance.js';
import type {
  AccountDTO,
  AccountDelegationDTO,
  CreateAccountInput,
  CreateEnvelopeInput,
  CreateWorkspaceInput,
  DelegateAccountInput,
  EnvelopeDTO,
  IfcoinRepository,
  LedgerEntryDTO,
  ReconcileCheckInput,
  UpdateAccountInput,
  UpdateEnvelopeInput,
  UserDTO,
  WorkspaceDTO,
} from './types.js';

export class DrizzleIfcoinRepository implements IfcoinRepository {
  constructor(private readonly db: AppDb) {}

  async getDefaultUser(): Promise<UserDTO> {
    const [existing] = await this.db.select().from(users).limit(1);
    if (existing) {
      return { id: existing.id, email: existing.email, name: existing.name };
    }
    const id = 'user_admin';
    const [created] = await this.db
      .insert(users)
      .values({ id, email: 'ismael@ifcoin.local', name: 'Ismael' })
      .returning();
    return { id: created.id, email: created.email, name: created.name };
  }

  async listWorkspaces(userId: string): Promise<WorkspaceDTO[]> {
    const rows = await this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        currency: workspaces.currency,
        isShared: workspaces.isShared,
        role: workspaceMembers.role,
        createdAt: workspaces.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, userId));

    return rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async getWorkspace(workspaceId: string, userId: string): Promise<WorkspaceDTO | null> {
    const [row] = await this.db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        currency: workspaces.currency,
        isShared: workspaces.isShared,
        role: workspaceMembers.role,
        createdAt: workspaces.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
      .limit(1);

    if (!row) return null;
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  async hasWorkspaceAccess(workspaceId: string, userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
      .limit(1);
    return Boolean(row);
  }

  async createWorkspace(userId: string, input: CreateWorkspaceInput): Promise<WorkspaceDTO> {
    const wsId = `ws_${crypto.randomUUID().slice(0, 8)}`;
    return this.db.transaction(async (tx) => {
      const [ws] = await tx
        .insert(workspaces)
        .values({
          id: wsId,
          name: input.name,
          currency: input.currency ?? 'BRL',
          isShared: input.isShared ?? false,
        })
        .returning();

      await tx.insert(workspaceMembers).values({
        id: `wm_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: ws.id,
        userId,
        role: 'OWNER',
      });

      return {
        id: ws.id,
        name: ws.name,
        currency: ws.currency,
        isShared: ws.isShared,
        role: 'OWNER',
        createdAt: ws.createdAt.toISOString(),
      };
    });
  }

  private async hydrateAccounts(
    rows: (typeof accounts.$inferSelect)[],
    activeWorkspaceId: string
  ): Promise<AccountDTO[]> {
    if (rows.length === 0) return [];

    const accountIds = rows.map((r) => r.id);
    const ownerIds = [...new Set(rows.map((r) => r.ownerId))];

    const [ownerRows, delegationRows] = await Promise.all([
      this.db.select().from(users).where(inArray(users.id, ownerIds)),
      this.db
        .select({
          accountId: accountDelegations.accountId,
          targetWorkspaceId: accountDelegations.targetWorkspaceId,
          targetWorkspaceName: workspaces.name,
          canWrite: accountDelegations.canWrite,
        })
        .from(accountDelegations)
        .innerJoin(workspaces, eq(accountDelegations.targetWorkspaceId, workspaces.id))
        .where(inArray(accountDelegations.accountId, accountIds)),
    ]);

    const ownerMap = new Map(ownerRows.map((u) => [u.id, u.name]));
    const delegationMap = new Map<string, AccountDelegationDTO[]>();
    for (const d of delegationRows) {
      const list = delegationMap.get(d.accountId) ?? [];
      list.push({
        targetWorkspaceId: d.targetWorkspaceId,
        targetWorkspaceName: d.targetWorkspaceName,
        canWrite: d.canWrite,
      });
      delegationMap.set(d.accountId, list);
    }

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      ownerId: r.ownerId,
      ownerName: ownerMap.get(r.ownerId) ?? 'Owner',
      name: r.name,
      institution: r.institution,
      type: r.type,
      currency: r.currency,
      initialBalanceCents: r.initialBalanceCents,
      currentBalanceCents: r.currentBalanceCents,
      lastCheckedCents: r.lastCheckedCents,
      lastCheckedAt: r.lastCheckedAt ? r.lastCheckedAt.toISOString() : null,
      isArchived: r.isArchived,
      creditLimitCents: r.creditLimitCents,
      closingDay: r.closingDay,
      dueDay: r.dueDay,
      isDelegated: r.workspaceId !== activeWorkspaceId,
      delegations: delegationMap.get(r.id) ?? [],
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async listAccounts(workspaceId: string, userId: string): Promise<AccountDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];

    const delegatedRows = await this.db
      .select({ accountId: accountDelegations.accountId })
      .from(accountDelegations)
      .where(eq(accountDelegations.targetWorkspaceId, workspaceId));

    const delegatedIds = delegatedRows.map((d) => d.accountId);
    const condition =
      delegatedIds.length > 0
        ? and(
            eq(accounts.isArchived, false),
            or(eq(accounts.workspaceId, workspaceId), inArray(accounts.id, delegatedIds))
          )
        : and(eq(accounts.isArchived, false), eq(accounts.workspaceId, workspaceId));

    const rows = await this.db.select().from(accounts).where(condition);
    return this.hydrateAccounts(rows, workspaceId);
  }

  async getAccount(
    accountId: string,
    workspaceId: string,
    userId: string
  ): Promise<AccountDTO | null> {
    const all = await this.listAccounts(workspaceId, userId);
    return all.find((a) => a.id === accountId) ?? null;
  }

  async createAccount(input: CreateAccountInput): Promise<AccountDTO> {
    validateInitialBalance(input.type, input.initialBalanceCents);
    const accountId = `acc_${crypto.randomUUID().slice(0, 8)}`;

    await this.db.transaction(async (tx) => {
      await tx.insert(accounts).values({
        id: accountId,
        workspaceId: input.workspaceId,
        ownerId: input.ownerId,
        name: input.name,
        institution: input.institution,
        type: input.type,
        currency: input.currency ?? 'BRL',
        initialBalanceCents: input.initialBalanceCents,
        currentBalanceCents: input.initialBalanceCents,
        lastCheckedCents: input.initialBalanceCents,
        lastCheckedAt: new Date(),
        creditLimitCents: input.creditLimitCents ?? null,
        closingDay: input.closingDay ?? null,
        dueDay: input.dueDay ?? null,
      });

      await tx.insert(ledgerEntries).values({
        id: `led_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: input.workspaceId,
        accountId,
        type: 'OPENING_BALANCE',
        amountCents: input.initialBalanceCents,
        description: `Saldo inicial: ${input.name}`,
        createdById: input.ownerId,
      });
    });

    const created = await this.getAccount(accountId, input.workspaceId, input.ownerId);
    if (!created) throw new Error('Failed to load created account');
    return created;
  }

  async updateAccount(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: UpdateAccountInput
  ): Promise<AccountDTO | null> {
    const existing = await this.getAccount(accountId, workspaceId, userId);
    if (!existing || existing.workspaceId !== workspaceId) return null;

    await this.db
      .update(accounts)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.institution !== undefined ? { institution: input.institution } : {}),
        ...(input.creditLimitCents !== undefined ? { creditLimitCents: input.creditLimitCents } : {}),
        ...(input.closingDay !== undefined ? { closingDay: input.closingDay } : {}),
        ...(input.dueDay !== undefined ? { dueDay: input.dueDay } : {}),
        ...(input.isArchived !== undefined ? { isArchived: input.isArchived } : {}),
        updatedAt: new Date(),
      })
      .where(eq(accounts.id, accountId));

    return this.getAccount(accountId, workspaceId, userId);
  }

  async delegateAccount(
    accountId: string,
    ownerId: string,
    input: DelegateAccountInput
  ): Promise<AccountDTO | null> {
    const [acc] = await this.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.ownerId, ownerId)))
      .limit(1);

    if (!acc) return null;
    if (!(await this.hasWorkspaceAccess(input.targetWorkspaceId, ownerId))) return null;

    if (input.remove) {
      await this.db
        .delete(accountDelegations)
        .where(
          and(
            eq(accountDelegations.accountId, accountId),
            eq(accountDelegations.targetWorkspaceId, input.targetWorkspaceId)
          )
        );
    } else {
      await this.db
        .insert(accountDelegations)
        .values({
          id: `del_${crypto.randomUUID().slice(0, 8)}`,
          accountId,
          targetWorkspaceId: input.targetWorkspaceId,
          canWrite: input.canWrite,
        })
        .onConflictDoUpdate({
          target: [accountDelegations.accountId, accountDelegations.targetWorkspaceId],
          set: { canWrite: input.canWrite },
        });
    }

    return this.getAccount(accountId, acc.workspaceId, ownerId);
  }

  async reconcileCheck(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: ReconcileCheckInput
  ) {
    assertSafeCents(input.actualCents, 'actualCents');
    const existing = await this.getAccount(accountId, workspaceId, userId);
    if (!existing) return null;

    const result = computeReconciliationDiff(existing.currentBalanceCents, input.actualCents);
    let adjustmentEntryId: string | null = null;
    const now = new Date();

    await this.db.transaction(async (tx) => {
      if (input.createAdjustment && result.diffCents !== 0) {
        adjustmentEntryId = `led_${crypto.randomUUID().slice(0, 8)}`;
        await tx.insert(ledgerEntries).values({
          id: adjustmentEntryId,
          workspaceId: existing.workspaceId,
          accountId: existing.id,
          type: 'RECONCILIATION_ADJUSTMENT',
          amountCents: result.diffCents,
          description: input.note?.trim() || 'Ajuste manual de conciliação',
          createdById: userId,
        });

        await tx
          .update(accounts)
          .set({
            currentBalanceCents: input.actualCents,
            lastCheckedCents: input.actualCents,
            lastCheckedAt: now,
            updatedAt: now,
          })
          .where(eq(accounts.id, accountId));
      } else {
        await tx
          .update(accounts)
          .set({
            lastCheckedCents: input.actualCents,
            lastCheckedAt: now,
            updatedAt: now,
          })
          .where(eq(accounts.id, accountId));
      }
    });

    const updated = await this.getAccount(accountId, workspaceId, userId);
    if (!updated) return null;

    return {
      account: updated,
      expectedCents: input.createAdjustment ? input.actualCents : result.expectedCents,
      actualCents: input.actualCents,
      diffCents: input.createAdjustment ? 0 : result.diffCents,
      adjustmentEntryId,
    };
  }

  async archiveAccount(accountId: string, workspaceId: string, userId: string): Promise<boolean> {
    const existing = await this.getAccount(accountId, workspaceId, userId);
    if (!existing || existing.workspaceId !== workspaceId) return false;
    await this.db
      .update(accounts)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(eq(accounts.id, accountId));
    return true;
  }

  async listEnvelopes(workspaceId: string, userId: string): Promise<EnvelopeDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];

    const rows = await this.db
      .select({
        id: envelopes.id,
        workspaceId: envelopes.workspaceId,
        accountId: envelopes.accountId,
        accountName: accounts.name,
        name: envelopes.name,
        targetAmountCents: envelopes.targetAmountCents,
        balanceCents: envelopes.balanceCents,
        createdAt: envelopes.createdAt,
      })
      .from(envelopes)
      .innerJoin(accounts, eq(envelopes.accountId, accounts.id))
      .where(eq(envelopes.workspaceId, workspaceId));

    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }

  async createEnvelope(userId: string, input: CreateEnvelopeInput): Promise<EnvelopeDTO> {
    if (!(await this.hasWorkspaceAccess(input.workspaceId, userId))) {
      throw new Error('Unauthorized workspace access');
    }
    const account = await this.getAccount(input.accountId, input.workspaceId, userId);
    if (!account) {
      throw new Error('Account not found in active workspace');
    }

    const balanceCents = input.balanceCents ?? 0;
    assertSafeCents(balanceCents, 'balanceCents');
    if (input.targetAmountCents != null) {
      assertSafeCents(input.targetAmountCents, 'targetAmountCents');
    }

    const id = `env_${crypto.randomUUID().slice(0, 8)}`;
    const [created] = await this.db
      .insert(envelopes)
      .values({
        id,
        workspaceId: input.workspaceId,
        accountId: input.accountId,
        name: input.name,
        targetAmountCents: input.targetAmountCents ?? null,
        balanceCents,
      })
      .returning();

    return {
      id: created.id,
      workspaceId: created.workspaceId,
      accountId: created.accountId,
      accountName: account.name,
      name: created.name,
      targetAmountCents: created.targetAmountCents,
      balanceCents: created.balanceCents,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async updateEnvelope(
    envelopeId: string,
    workspaceId: string,
    userId: string,
    input: UpdateEnvelopeInput
  ): Promise<EnvelopeDTO | null> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return null;

    if (input.balanceCents !== undefined) assertSafeCents(input.balanceCents, 'balanceCents');
    if (input.targetAmountCents != null) {
      assertSafeCents(input.targetAmountCents, 'targetAmountCents');
    }

    const [updated] = await this.db
      .update(envelopes)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.targetAmountCents !== undefined
          ? { targetAmountCents: input.targetAmountCents }
          : {}),
        ...(input.balanceCents !== undefined ? { balanceCents: input.balanceCents } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(envelopes.id, envelopeId), eq(envelopes.workspaceId, workspaceId)))
      .returning();

    if (!updated) return null;
    const all = await this.listEnvelopes(workspaceId, userId);
    return all.find((e) => e.id === updated.id) ?? null;
  }

  async listLedgerEntries(
    workspaceId: string,
    userId: string,
    limit = 20
  ): Promise<LedgerEntryDTO[]> {
    const visibleAccounts = await this.listAccounts(workspaceId, userId);
    if (visibleAccounts.length === 0) return [];

    const accountMap = new Map(visibleAccounts.map((a) => [a.id, a.name]));
    const rows = await this.db
      .select()
      .from(ledgerEntries)
      .where(inArray(ledgerEntries.accountId, visibleAccounts.map((a) => a.id)))
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(limit);

    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      accountId: r.accountId,
      accountName: accountMap.get(r.accountId) ?? 'Conta',
      type: r.type,
      amountCents: r.amountCents,
      description: r.description,
      createdById: r.createdById,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
