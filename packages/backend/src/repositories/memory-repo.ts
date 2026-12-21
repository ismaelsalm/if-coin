import crypto from 'node:crypto';
import type { AccountType, LedgerEntryType, WorkspaceRole } from '../db/schema.js';
import {
  assertSafeCents,
  computeReconciliationDiff,
  validateInitialBalance,
} from '../domain/finance.js';
import type {
  AccountDTO,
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

interface StoredAccount {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  institution: string;
  type: AccountType;
  currency: string;
  initialBalanceCents: number;
  currentBalanceCents: number;
  lastCheckedCents: number | null;
  lastCheckedAt: string | null;
  isArchived: boolean;
  creditLimitCents: number | null;
  closingDay: number | null;
  dueDay: number | null;
  createdAt: string;
}

interface StoredWorkspace {
  id: string;
  name: string;
  currency: string;
  isShared: boolean;
  createdAt: string;
}

interface StoredMember {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

interface StoredDelegation {
  accountId: string;
  targetWorkspaceId: string;
  canWrite: boolean;
}

interface StoredEnvelope {
  id: string;
  workspaceId: string;
  accountId: string;
  name: string;
  targetAmountCents: number | null;
  balanceCents: number;
  createdAt: string;
}

interface StoredLedgerEntry {
  id: string;
  workspaceId: string;
  accountId: string;
  type: LedgerEntryType;
  amountCents: number;
  description: string;
  createdById: string;
  createdAt: string;
}

export class MemoryIfcoinRepository implements IfcoinRepository {
  private users: UserDTO[] = [];
  private workspaces: StoredWorkspace[] = [];
  private members: StoredMember[] = [];
  private accounts: StoredAccount[] = [];
  private delegations: StoredDelegation[] = [];
  private envelopes: StoredEnvelope[] = [];
  private ledger: StoredLedgerEntry[] = [];

  constructor(seed = true) {
    if (seed) {
      this.seedDemoData();
    }
  }

  private seedDemoData() {
    const now = new Date().toISOString();
    this.users.push({ id: 'user_admin', email: 'ismael@ifcoin.local', name: 'Ismael' });

    this.workspaces.push(
      { id: 'ws_personal', name: 'Minhas Finanças', currency: 'BRL', isShared: false, createdAt: now },
      { id: 'ws_apartamento', name: 'Apartamento', currency: 'BRL', isShared: true, createdAt: now },
      { id: 'ws_venture', name: 'Venture', currency: 'BRL', isShared: true, createdAt: now }
    );

    this.members.push(
      { workspaceId: 'ws_personal', userId: 'user_admin', role: 'OWNER' },
      { workspaceId: 'ws_apartamento', userId: 'user_admin', role: 'OWNER' },
      { workspaceId: 'ws_venture', userId: 'user_admin', role: 'OWNER' }
    );

    this.accounts.push(
      {
        id: 'acc_nubank_cc',
        workspaceId: 'ws_personal',
        ownerId: 'user_admin',
        name: 'Nubank Corrente',
        institution: 'Nubank',
        type: 'CHECKING',
        currency: 'BRL',
        initialBalanceCents: 842000,
        currentBalanceCents: 842000,
        lastCheckedCents: 842000,
        lastCheckedAt: now,
        isArchived: false,
        creditLimitCents: null,
        closingDay: null,
        dueDay: null,
        createdAt: now,
      },
      {
        id: 'acc_nubank_uv',
        workspaceId: 'ws_personal',
        ownerId: 'user_admin',
        name: 'Nubank Cartão Ultravioleta',
        institution: 'Nubank',
        type: 'CREDIT_CARD',
        currency: 'BRL',
        initialBalanceCents: -215000,
        currentBalanceCents: -215000,
        lastCheckedCents: -222950,
        lastCheckedAt: now,
        isArchived: false,
        creditLimitCents: 1200000,
        closingDay: 25,
        dueDay: 5,
        createdAt: now,
      },
      {
        id: 'acc_nubank_apt',
        workspaceId: 'ws_personal',
        ownerId: 'user_admin',
        name: 'Nubank Caixinha Apartamento',
        institution: 'Nubank',
        type: 'SAVINGS',
        currency: 'BRL',
        initialBalanceCents: 1000000,
        currentBalanceCents: 1000000,
        lastCheckedCents: 1000000,
        lastCheckedAt: now,
        isArchived: false,
        creditLimitCents: null,
        closingDay: null,
        dueDay: null,
        createdAt: now,
      },
      {
        id: 'acc_xp_inv',
        workspaceId: 'ws_personal',
        ownerId: 'user_admin',
        name: 'XP Investimentos',
        institution: 'XP',
        type: 'INVESTMENT',
        currency: 'BRL',
        initialBalanceCents: 3373000,
        currentBalanceCents: 3373000,
        lastCheckedCents: 3373000,
        lastCheckedAt: now,
        isArchived: false,
        creditLimitCents: null,
        closingDay: null,
        dueDay: null,
        createdAt: now,
      },
      {
        id: 'acc_carteira',
        workspaceId: 'ws_personal',
        ownerId: 'user_admin',
        name: 'Carteira',
        institution: 'Espécie',
        type: 'CASH',
        currency: 'BRL',
        initialBalanceCents: 42000,
        currentBalanceCents: 42000,
        lastCheckedCents: 42000,
        lastCheckedAt: now,
        isArchived: false,
        creditLimitCents: null,
        closingDay: null,
        dueDay: null,
        createdAt: now,
      }
    );

    this.delegations.push({
      accountId: 'acc_nubank_apt',
      targetWorkspaceId: 'ws_apartamento',
      canWrite: true,
    });

    this.envelopes.push(
      {
        id: 'env_emergencia',
        workspaceId: 'ws_personal',
        accountId: 'acc_xp_inv',
        name: 'Reserva de Emergência',
        targetAmountCents: 3000000,
        balanceCents: 2400000,
        createdAt: now,
      },
      {
        id: 'env_carro',
        workspaceId: 'ws_personal',
        accountId: 'acc_xp_inv',
        name: 'Troca de Carro',
        targetAmountCents: 5000000,
        balanceCents: 973000,
        createdAt: now,
      },
      {
        id: 'env_ferias',
        workspaceId: 'ws_personal',
        accountId: 'acc_nubank_cc',
        name: 'Férias 2027',
        targetAmountCents: 600000,
        balanceCents: 280000,
        createdAt: now,
      }
    );

    for (const acc of this.accounts) {
      this.ledger.push({
        id: `led_init_${acc.id}`,
        workspaceId: acc.workspaceId,
        accountId: acc.id,
        type: 'OPENING_BALANCE',
        amountCents: acc.initialBalanceCents,
        description: `Saldo inicial: ${acc.name}`,
        createdById: acc.ownerId,
        createdAt: now,
      });
    }
  }

  async getDefaultUser(): Promise<UserDTO> {
    if (this.users.length === 0) {
      const user = { id: 'user_admin', email: 'ismael@ifcoin.local', name: 'Ismael' };
      this.users.push(user);
    }
    return this.users[0];
  }

  async listWorkspaces(userId: string): Promise<WorkspaceDTO[]> {
    return this.members
      .filter((m) => m.userId === userId)
      .map((m) => {
        const ws = this.workspaces.find((w) => w.id === m.workspaceId)!;
        return { ...ws, role: m.role };
      });
  }

  async getWorkspace(workspaceId: string, userId: string): Promise<WorkspaceDTO | null> {
    const member = this.members.find(
      (m) => m.workspaceId === workspaceId && m.userId === userId
    );
    if (!member) return null;
    const ws = this.workspaces.find((w) => w.id === workspaceId);
    return ws ? { ...ws, role: member.role } : null;
  }

  async hasWorkspaceAccess(workspaceId: string, userId: string): Promise<boolean> {
    return this.members.some((m) => m.workspaceId === workspaceId && m.userId === userId);
  }

  async createWorkspace(userId: string, input: CreateWorkspaceInput): Promise<WorkspaceDTO> {
    const ws: StoredWorkspace = {
      id: `ws_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      currency: input.currency ?? 'BRL',
      isShared: input.isShared ?? false,
      createdAt: new Date().toISOString(),
    };
    this.workspaces.push(ws);
    this.members.push({ workspaceId: ws.id, userId, role: 'OWNER' });
    return { ...ws, role: 'OWNER' };
  }

  private toAccountDTO(acc: StoredAccount, activeWorkspaceId: string): AccountDTO {
    const owner = this.users.find((u) => u.id === acc.ownerId);
    const dels = this.delegations
      .filter((d) => d.accountId === acc.id)
      .map((d) => ({
        targetWorkspaceId: d.targetWorkspaceId,
        targetWorkspaceName:
          this.workspaces.find((w) => w.id === d.targetWorkspaceId)?.name ?? d.targetWorkspaceId,
        canWrite: d.canWrite,
      }));

    return {
      ...acc,
      ownerName: owner?.name ?? 'Owner',
      isDelegated: acc.workspaceId !== activeWorkspaceId,
      delegations: dels,
    };
  }

  async listAccounts(workspaceId: string, userId: string): Promise<AccountDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    const delegatedIds = new Set(
      this.delegations
        .filter((d) => d.targetWorkspaceId === workspaceId)
        .map((d) => d.accountId)
    );
    return this.accounts
      .filter(
        (a) => !a.isArchived && (a.workspaceId === workspaceId || delegatedIds.has(a.id))
      )
      .map((a) => this.toAccountDTO(a, workspaceId));
  }

  async getAccount(
    accountId: string,
    workspaceId: string,
    userId: string
  ): Promise<AccountDTO | null> {
    const list = await this.listAccounts(workspaceId, userId);
    return list.find((a) => a.id === accountId) ?? null;
  }

  async createAccount(input: CreateAccountInput): Promise<AccountDTO> {
    validateInitialBalance(input.type, input.initialBalanceCents);
    const now = new Date().toISOString();
    const acc: StoredAccount = {
      id: `acc_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: input.workspaceId,
      ownerId: input.ownerId,
      name: input.name,
      institution: input.institution,
      type: input.type,
      currency: input.currency ?? 'BRL',
      initialBalanceCents: input.initialBalanceCents,
      currentBalanceCents: input.initialBalanceCents,
      lastCheckedCents: input.initialBalanceCents,
      lastCheckedAt: now,
      isArchived: false,
      creditLimitCents: input.creditLimitCents ?? null,
      closingDay: input.closingDay ?? null,
      dueDay: input.dueDay ?? null,
      createdAt: now,
    };
    this.accounts.push(acc);
    this.ledger.push({
      id: `led_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: input.workspaceId,
      accountId: acc.id,
      type: 'OPENING_BALANCE',
      amountCents: input.initialBalanceCents,
      description: `Saldo inicial: ${input.name}`,
      createdById: input.ownerId,
      createdAt: now,
    });
    return this.toAccountDTO(acc, input.workspaceId);
  }

  async updateAccount(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: UpdateAccountInput
  ): Promise<AccountDTO | null> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return null;
    const acc = this.accounts.find(
      (a) => a.id === accountId && a.workspaceId === workspaceId && !a.isArchived
    );
    if (!acc) return null;
    if (input.name !== undefined) acc.name = input.name;
    if (input.institution !== undefined) acc.institution = input.institution;
    if (input.creditLimitCents !== undefined) acc.creditLimitCents = input.creditLimitCents;
    if (input.closingDay !== undefined) acc.closingDay = input.closingDay;
    if (input.dueDay !== undefined) acc.dueDay = input.dueDay;
    if (input.isArchived !== undefined) acc.isArchived = input.isArchived;
    return this.toAccountDTO(acc, workspaceId);
  }

  async delegateAccount(
    accountId: string,
    ownerId: string,
    input: DelegateAccountInput
  ): Promise<AccountDTO | null> {
    const acc = this.accounts.find((a) => a.id === accountId && a.ownerId === ownerId);
    if (!acc) return null;
    if (!(await this.hasWorkspaceAccess(input.targetWorkspaceId, ownerId))) return null;

    const idx = this.delegations.findIndex(
      (d) => d.accountId === accountId && d.targetWorkspaceId === input.targetWorkspaceId
    );

    if (input.remove) {
      if (idx >= 0) this.delegations.splice(idx, 1);
    } else if (idx >= 0) {
      this.delegations[idx].canWrite = input.canWrite;
    } else {
      this.delegations.push({
        accountId,
        targetWorkspaceId: input.targetWorkspaceId,
        canWrite: input.canWrite,
      });
    }

    return this.toAccountDTO(acc, acc.workspaceId);
  }

  async reconcileCheck(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: ReconcileCheckInput
  ) {
    assertSafeCents(input.actualCents, 'actualCents');
    const visible = await this.getAccount(accountId, workspaceId, userId);
    if (!visible) return null;

    const acc = this.accounts.find((a) => a.id === accountId)!;
    const result = computeReconciliationDiff(acc.currentBalanceCents, input.actualCents);
    const now = new Date().toISOString();
    let adjustmentEntryId: string | null = null;

    acc.lastCheckedCents = input.actualCents;
    acc.lastCheckedAt = now;

    if (input.createAdjustment && result.diffCents !== 0) {
      adjustmentEntryId = `led_${crypto.randomUUID().slice(0, 8)}`;
      this.ledger.push({
        id: adjustmentEntryId,
        workspaceId: acc.workspaceId,
        accountId: acc.id,
        type: 'RECONCILIATION_ADJUSTMENT',
        amountCents: result.diffCents,
        description: input.note?.trim() || 'Ajuste manual de conciliação',
        createdById: userId,
        createdAt: now,
      });
      acc.currentBalanceCents = input.actualCents;
    }

    return {
      account: this.toAccountDTO(acc, workspaceId),
      expectedCents: input.createAdjustment ? input.actualCents : result.expectedCents,
      actualCents: input.actualCents,
      diffCents: input.createAdjustment ? 0 : result.diffCents,
      adjustmentEntryId,
    };
  }

  async archiveAccount(accountId: string, workspaceId: string, userId: string): Promise<boolean> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return false;
    const acc = this.accounts.find((a) => a.id === accountId && a.workspaceId === workspaceId);
    if (!acc) return false;
    acc.isArchived = true;
    return true;
  }

  async listEnvelopes(workspaceId: string, userId: string): Promise<EnvelopeDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    return this.envelopes
      .filter((e) => e.workspaceId === workspaceId)
      .map((e) => ({
        ...e,
        accountName: this.accounts.find((a) => a.id === e.accountId)?.name ?? 'Conta',
      }));
  }

  async createEnvelope(userId: string, input: CreateEnvelopeInput): Promise<EnvelopeDTO> {
    if (!(await this.hasWorkspaceAccess(input.workspaceId, userId))) {
      throw new Error('Unauthorized workspace access');
    }
    const account = await this.getAccount(input.accountId, input.workspaceId, userId);
    if (!account) throw new Error('Account not found in active workspace');

    const balanceCents = input.balanceCents ?? 0;
    assertSafeCents(balanceCents, 'balanceCents');
    if (input.targetAmountCents != null) {
      assertSafeCents(input.targetAmountCents, 'targetAmountCents');
    }

    const env: StoredEnvelope = {
      id: `env_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: input.workspaceId,
      accountId: input.accountId,
      name: input.name,
      targetAmountCents: input.targetAmountCents ?? null,
      balanceCents,
      createdAt: new Date().toISOString(),
    };
    this.envelopes.push(env);
    return { ...env, accountName: account.name };
  }

  async updateEnvelope(
    envelopeId: string,
    workspaceId: string,
    userId: string,
    input: UpdateEnvelopeInput
  ): Promise<EnvelopeDTO | null> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return null;
    const env = this.envelopes.find(
      (e) => e.id === envelopeId && e.workspaceId === workspaceId
    );
    if (!env) return null;
    if (input.name !== undefined) env.name = input.name;
    if (input.targetAmountCents !== undefined) env.targetAmountCents = input.targetAmountCents;
    if (input.balanceCents !== undefined) {
      assertSafeCents(input.balanceCents, 'balanceCents');
      env.balanceCents = input.balanceCents;
    }
    return {
      ...env,
      accountName: this.accounts.find((a) => a.id === env.accountId)?.name ?? 'Conta',
    };
  }

  async listLedgerEntries(
    workspaceId: string,
    userId: string,
    limit = 20
  ): Promise<LedgerEntryDTO[]> {
    const visibleAccounts = await this.listAccounts(workspaceId, userId);
    const accMap = new Map(visibleAccounts.map((a) => [a.id, a.name]));
    return this.ledger
      .filter((l) => accMap.has(l.accountId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((l) => ({
        ...l,
        accountName: accMap.get(l.accountId) ?? 'Conta',
      }));
  }
}
