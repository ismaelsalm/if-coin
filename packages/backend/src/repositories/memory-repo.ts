import crypto from 'node:crypto';
import { DEFAULT_CATEGORIES } from '../db/default-categories.js';
import type {
  AccountType,
  CategoryKind,
  LedgerEntryStatus,
  LedgerEntryType,
  WorkspaceRole,
} from '../db/schema.js';
import {
  normalizeMerchant,
  suggestCategoryFromHistory,
  type CategorizedDescription,
} from '../domain/categorizer.js';
import {
  assertSafeCents,
  computeReconciliationDiff,
  validateInitialBalance,
} from '../domain/finance.js';
import { computeImportHash } from '../domain/importer/hash.js';
import type { ParsedStatementRow } from '../domain/importer/types.js';
import {
  computeInstallmentDates,
  splitInstallmentsCents,
} from '../domain/installments.js';
import type {
  AccountDTO,
  CategoryDTO,
  CategorySuggestionDTO,
  CommitImportInput,
  CommitImportResult,
  CreateAccountInput,
  CreateCategoryInput,
  CreateEnvelopeInput,
  CreateLedgerEntryInput,
  CreateLedgerEntryResult,
  CreateTransferInput,
  CreateTransferResult,
  CreateWorkspaceInput,
  DelegateAccountInput,
  EnvelopeDTO,
  IfcoinRepository,
  ImportPreviewResult,
  ImportPreviewRow,
  InstallmentGroupDTO,
  InstallmentPlanDTO,
  LedgerEditableStatus,
  LedgerEntryDTO,
  LedgerQueryFilters,
  LedgerQueryResult,
  PayeeRuleDTO,
  ReconcileCheckInput,
  UpdateAccountInput,
  UpdateEnvelopeInput,
  UpdateLedgerEntryInput,
  UserDTO,
  WorkspaceDTO,
} from './types.js';
import { RepositoryError } from './types.js';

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
  occurredAt: string;
  categoryId: string | null;
  status: LedgerEntryStatus;
  installmentPlanId: string | null;
  installmentIndex: number | null;
  installmentTotal: number | null;
  transferGroupId: string | null;
  externalId: string | null;
  importHash: string | null;
  attachmentRef: string | null;
}

interface StoredCategory {
  id: string;
  workspaceId: string;
  name: string;
  kind: CategoryKind;
  color: string | null;
  createdAt: string;
}

interface StoredPayeeRule {
  id: string;
  workspaceId: string;
  normalizedPattern: string;
  displayPayee: string;
  categoryId: string;
  hitCount: number;
  updatedAt: string;
}

interface StoredInstallmentPlan {
  id: string;
  workspaceId: string;
  accountId: string;
  categoryId: string | null;
  description: string;
  totalAmountCents: number;
  installmentCount: number;
  startDate: string;
  createdById: string;
  createdAt: string;
}

function occurredAtForDate(dateISO: string): string {
  return `${dateISO}T12:00:00.000Z`;
}

function coerceOccurredAt(value?: string | Date): string {
  if (value === undefined) return new Date().toISOString();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new RepositoryError('VALIDATION', 'Invalid occurredAt date');
    }
    return value.toISOString();
  }
  const text = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const verified = new Date(Date.UTC(year, month - 1, day));
    if (
      verified.getUTCFullYear() !== year ||
      verified.getUTCMonth() !== month - 1 ||
      verified.getUTCDate() !== day
    ) {
      throw new RepositoryError('VALIDATION', `Invalid occurredAt date: ${text}`);
    }
    return occurredAtForDate(text);
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    throw new RepositoryError('VALIDATION', `Invalid occurredAt date: ${text}`);
  }
  return parsed.toISOString();
}

export class MemoryIfcoinRepository implements IfcoinRepository {
  private users: UserDTO[] = [];
  private workspaces: StoredWorkspace[] = [];
  private members: StoredMember[] = [];
  private accounts: StoredAccount[] = [];
  private delegations: StoredDelegation[] = [];
  private envelopes: StoredEnvelope[] = [];
  private ledger: StoredLedgerEntry[] = [];
  private categories: StoredCategory[] = [];
  private payeeRules: StoredPayeeRule[] = [];
  private installmentPlans: StoredInstallmentPlan[] = [];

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

    for (const workspace of this.workspaces) {
      this.seedDefaultCategories(workspace.id, now);
    }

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
        occurredAt: now,
        categoryId: null,
        status: 'CLEARED',
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId: null,
        externalId: null,
        importHash: null,
        attachmentRef: null,
      });
    }
  }

  private seedDefaultCategories(workspaceId: string, now: string): void {
    const workspacePrefix = workspaceId.replace(/^ws_/, '');
    for (const category of DEFAULT_CATEGORIES) {
      const slug = category.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      this.categories.push({
        id: `cat_${workspacePrefix}_${slug}`,
        workspaceId,
        name: category.name,
        kind: category.kind,
        color: null,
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
    this.seedDefaultCategories(ws.id, ws.createdAt);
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
      occurredAt: now,
      categoryId: null,
      status: 'CLEARED',
      installmentPlanId: null,
      installmentIndex: null,
      installmentTotal: null,
      transferGroupId: null,
      externalId: null,
      importHash: null,
      attachmentRef: null,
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
        occurredAt: now,
        categoryId: null,
        status: 'CLEARED',
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId: null,
        externalId: null,
        importHash: null,
        attachmentRef: null,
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
    const result = await this.queryLedger(workspaceId, userId);
    return result.entries.slice(0, limit);
  }

  private toLedgerDTO(entry: StoredLedgerEntry): LedgerEntryDTO {
    return {
      ...entry,
      accountName: this.accounts.find((account) => account.id === entry.accountId)?.name ?? 'Conta',
      categoryName:
        this.categories.find((category) => category.id === entry.categoryId)?.name ?? null,
    };
  }

  private requireWorkspaceMember(workspaceId: string, userId: string): void {
    if (!this.members.some((member) => member.workspaceId === workspaceId && member.userId === userId)) {
      throw new RepositoryError('FORBIDDEN', 'Forbidden workspace access');
    }
  }

  private requireWritableAccount(
    accountId: string,
    workspaceId: string,
    userId: string,
    allowArchived = false
  ): StoredAccount {
    this.requireWorkspaceMember(workspaceId, userId);
    const account = this.accounts.find((candidate) => candidate.id === accountId);
    if (!account) throw new RepositoryError('NOT_FOUND', 'Account not found');
    if (account.workspaceId !== workspaceId) {
      const delegation = this.delegations.find(
        (candidate) =>
          candidate.accountId === accountId && candidate.targetWorkspaceId === workspaceId
      );
      if (!delegation) throw new RepositoryError('NOT_FOUND', 'Account not found');
      if (!delegation.canWrite) {
        throw new RepositoryError(
          'FORBIDDEN',
          'This delegated account is read-only in the active workspace'
        );
      }
    }
    if (account.isArchived && !allowArchived) {
      throw new RepositoryError('NOT_FOUND', 'Account is archived');
    }
    return account;
  }

  private requireCategory(workspaceId: string, categoryId: string): StoredCategory {
    const category = this.categories.find(
      (candidate) => candidate.id === categoryId && candidate.workspaceId === workspaceId
    );
    if (!category) throw new RepositoryError('VALIDATION', 'Category not found in active workspace');
    return category;
  }

  private toPlanDTO(plan: StoredInstallmentPlan): InstallmentPlanDTO {
    return { ...plan };
  }

  private upsertPayeeRule(
    workspaceId: string,
    description: string,
    categoryId: string
  ): PayeeRuleDTO | null {
    const normalizedPattern = normalizeMerchant(description);
    if (!normalizedPattern) return null;
    this.requireCategory(workspaceId, categoryId);
    const displayPayee = description.trim().slice(0, 500) || normalizedPattern;
    const existing = this.payeeRules.find(
      (rule) =>
        rule.workspaceId === workspaceId && rule.normalizedPattern === normalizedPattern
    );
    if (existing) {
      existing.displayPayee = displayPayee;
      existing.categoryId = categoryId;
      existing.hitCount += 1;
      existing.updatedAt = new Date().toISOString();
      return { ...existing };
    }
    const rule: StoredPayeeRule = {
      id: `rule_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      normalizedPattern,
      displayPayee,
      categoryId,
      hitCount: 1,
      updatedAt: new Date().toISOString(),
    };
    this.payeeRules.push(rule);
    return { ...rule };
  }

  private predictionContext(workspaceId: string): {
    categories: { id: string; name: string }[];
    rules: { normalizedPattern: string; categoryId: string; hitCount: number }[];
    training: CategorizedDescription[];
  } {
    return {
      categories: this.categories
        .filter((category) => category.workspaceId === workspaceId)
        .map((category) => ({ id: category.id, name: category.name })),
      rules: this.payeeRules
        .filter((rule) => rule.workspaceId === workspaceId)
        .map((rule) => ({
          normalizedPattern: rule.normalizedPattern,
          categoryId: rule.categoryId,
          hitCount: rule.hitCount,
        })),
      training: this.ledger
        .filter(
          (entry) =>
            entry.workspaceId === workspaceId &&
            entry.status !== 'VOID' &&
            entry.categoryId !== null
        )
        .map((entry) => ({ description: entry.description, categoryId: entry.categoryId })),
    };
  }

  private readImportSignatures(accountId: string): {
    hashes: Set<string>;
    external: Map<string, { amountCents: number; dateISO: string }[]>;
  } {
    const hashes = new Set<string>();
    const external = new Map<string, { amountCents: number; dateISO: string }[]>();
    for (const entry of this.ledger) {
      if (entry.accountId !== accountId) continue;
      if (entry.importHash) hashes.add(entry.importHash);
      if (entry.externalId) {
        const signatures = external.get(entry.externalId) ?? [];
        signatures.push({
          amountCents: entry.amountCents,
          dateISO: entry.occurredAt.slice(0, 10),
        });
        external.set(entry.externalId, signatures);
      }
    }
    return { hashes, external };
  }

  private hasExternalSignature(
    external: Map<string, { amountCents: number; dateISO: string }[]>,
    externalId: string | null,
    amountCents: number,
    dateISO: string
  ): boolean {
    if (!externalId) return false;
    return (external.get(externalId) ?? []).some(
      (signature) => signature.amountCents === amountCents && signature.dateISO === dateISO
    );
  }

  async listCategories(workspaceId: string, userId: string): Promise<CategoryDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    return this.categories
      .filter((category) => category.workspaceId === workspaceId)
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
      .map((category) => ({ ...category }));
  }

  async createCategory(
    workspaceId: string,
    userId: string,
    input: CreateCategoryInput
  ): Promise<CategoryDTO> {
    this.requireWorkspaceMember(workspaceId, userId);
    const name = input.name.trim();
    if (!name) throw new RepositoryError('VALIDATION', 'Category name is required');
    if (
      this.categories.some(
        (category) => category.workspaceId === workspaceId && category.name === name
      )
    ) {
      throw new RepositoryError('CONFLICT', `Category "${name}" already exists`);
    }
    const category: StoredCategory = {
      id: `cat_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      name,
      kind: input.kind ?? 'EXPENSE',
      color: input.color?.trim() || null,
      createdAt: new Date().toISOString(),
    };
    this.categories.push(category);
    return { ...category };
  }

  async queryLedger(
    workspaceId: string,
    userId: string,
    filters: LedgerQueryFilters = {}
  ): Promise<LedgerQueryResult> {
    const empty: LedgerQueryResult = {
      entries: [],
      totals: { incomeCents: 0, expenseCents: 0, netCents: 0 },
      installmentGroups: [],
    };
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return empty;
    const visibleAccounts = await this.listAccounts(workspaceId, userId);
    const visibleIds = new Set(visibleAccounts.map((account) => account.id));
    if (visibleIds.size === 0) return empty;

    if (filters.month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(filters.month)) {
      throw new RepositoryError('VALIDATION', 'month must use YYYY-MM format');
    }
    const search = filters.search?.trim().toLowerCase();
    const entries = this.ledger
      .filter((entry) => {
        if (entry.workspaceId !== workspaceId || !visibleIds.has(entry.accountId)) return false;
        if (filters.status) {
          if (entry.status !== filters.status) return false;
        } else if (entry.status === 'VOID') {
          return false;
        }
        if (filters.month && entry.occurredAt.slice(0, 7) !== filters.month) return false;
        if (filters.accountId && entry.accountId !== filters.accountId) return false;
        if (filters.categoryId && entry.categoryId !== filters.categoryId) return false;
        if (search && !entry.description.toLowerCase().includes(search)) return false;
        return true;
      })
      .sort(
        (left, right) =>
          right.occurredAt.localeCompare(left.occurredAt) ||
          right.createdAt.localeCompare(left.createdAt) ||
          right.id.localeCompare(left.id)
      )
      .map((entry) => this.toLedgerDTO(entry));

    let incomeCents = 0;
    let expenseCents = 0;
    for (const entry of entries) {
      if (entry.amountCents > 0) incomeCents += entry.amountCents;
      if (entry.amountCents < 0) expenseCents += entry.amountCents;
    }
    const totals = { incomeCents, expenseCents, netCents: incomeCents + expenseCents };
    if (!filters.groupInstallments) return { entries, totals, installmentGroups: [] };

    const groups = new Map<string, InstallmentGroupDTO>();
    for (const entry of entries) {
      if (!entry.installmentPlanId) continue;
      const plan = this.installmentPlans.find(
        (candidate) =>
          candidate.id === entry.installmentPlanId && candidate.workspaceId === workspaceId
      );
      if (!plan) continue;
      let group = groups.get(plan.id);
      if (!group) {
        group = {
          planId: plan.id,
          workspaceId: plan.workspaceId,
          accountId: plan.accountId,
          accountName: entry.accountName,
          categoryId: plan.categoryId,
          categoryName: entry.categoryName,
          description: plan.description,
          totalAmountCents: plan.totalAmountCents,
          installmentCount: plan.installmentCount,
          startDate: plan.startDate,
          entries: [],
        };
        groups.set(plan.id, group);
      }
      group.entries.push(entry);
    }
    const installmentGroups = [...groups.values()].map((group) => ({
      ...group,
      entries: group.entries.sort(
        (left, right) => (left.installmentIndex ?? 0) - (right.installmentIndex ?? 0)
      ),
    }));
    return { entries, totals, installmentGroups };
  }

  async createLedgerEntry(
    userId: string,
    input: CreateLedgerEntryInput
  ): Promise<CreateLedgerEntryResult> {
    assertSafeCents(input.amountCents, 'amountCents');
    if (input.amountCents === 0) {
      throw new RepositoryError('VALIDATION', 'Transaction amount must be non-zero');
    }
    const installmentCount = input.installmentCount ?? 1;
    if (!Number.isSafeInteger(installmentCount) || installmentCount < 1) {
      throw new RepositoryError('VALIDATION', 'installmentCount must be a positive integer');
    }
    const description = input.description.trim();
    if (!description) throw new RepositoryError('VALIDATION', 'Description is required');
    const direction: 'INCOME' | 'EXPENSE' = input.amountCents > 0 ? 'INCOME' : 'EXPENSE';
    if (input.type && input.type !== direction) {
      throw new RepositoryError('VALIDATION', 'Transaction type does not match amount sign');
    }
    const status = input.status ?? 'CLEARED';
    if (status !== 'CLEARED' && status !== 'PENDING') {
      throw new RepositoryError('VALIDATION', 'Status must be CLEARED or PENDING');
    }
    const account = this.requireWritableAccount(input.accountId, input.workspaceId, userId);
    const categoryId = input.categoryId ?? null;
    if (categoryId) this.requireCategory(input.workspaceId, categoryId);

    const occurredAt = coerceOccurredAt(input.occurredAt);
    const purchaseDate = occurredAt.slice(0, 10);
    const now = new Date().toISOString();
    const attachmentRef = input.attachmentRef?.trim() || null;
    const created: StoredLedgerEntry[] = [];
    let plan: InstallmentPlanDTO | null = null;

    if (installmentCount > 1) {
      const planId = `plan_${crypto.randomUUID().slice(0, 8)}`;
      const storedPlan: StoredInstallmentPlan = {
        id: planId,
        workspaceId: input.workspaceId,
        accountId: account.id,
        categoryId,
        description,
        totalAmountCents: input.amountCents,
        installmentCount,
        startDate: purchaseDate,
        createdById: userId,
        createdAt: now,
      };
      const dates = computeInstallmentDates(purchaseDate, installmentCount, account.closingDay);
      const amounts = splitInstallmentsCents(input.amountCents, installmentCount);
      amounts.forEach((amount, index) => {
        created.push({
          id: `led_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: input.workspaceId,
          accountId: account.id,
          type: direction,
          amountCents: amount,
          description,
          createdById: userId,
          createdAt: now,
          occurredAt: occurredAtForDate(dates[index]),
          categoryId,
          status,
          installmentPlanId: planId,
          installmentIndex: index + 1,
          installmentTotal: installmentCount,
          transferGroupId: null,
          externalId: null,
          importHash: null,
          attachmentRef,
        });
      });
      this.installmentPlans.push(storedPlan);
      plan = this.toPlanDTO(storedPlan);
    } else {
      created.push({
        id: `led_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: input.workspaceId,
        accountId: account.id,
        type: direction,
        amountCents: input.amountCents,
        description,
        createdById: userId,
        createdAt: now,
        occurredAt,
        categoryId,
        status,
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId: null,
        externalId: null,
        importHash: null,
        attachmentRef,
      });
    }

    this.ledger.push(...created);
    account.currentBalanceCents += input.amountCents;
    if (categoryId) this.upsertPayeeRule(input.workspaceId, description, categoryId);
    return {
      entries: created.map((entry) => this.toLedgerDTO(entry)),
      installmentPlan: plan,
    };
  }

  async createTransfer(userId: string, input: CreateTransferInput): Promise<CreateTransferResult> {
    assertSafeCents(input.amountCents, 'amountCents');
    if (input.amountCents <= 0) {
      throw new RepositoryError('VALIDATION', 'Transfer amount must be positive');
    }
    if (input.fromAccountId === input.toAccountId) {
      throw new RepositoryError('VALIDATION', 'Transfer source and destination must be different');
    }
    const description = input.description?.trim() || 'Transferência entre contas';
    const occurredAt = coerceOccurredAt(input.occurredAt);
    const status = input.status ?? 'CLEARED';
    if (status !== 'CLEARED' && status !== 'PENDING') {
      throw new RepositoryError('VALIDATION', 'Status must be CLEARED or PENDING');
    }
    const source = this.requireWritableAccount(input.fromAccountId, input.workspaceId, userId);
    const destination = this.requireWritableAccount(input.toAccountId, input.workspaceId, userId);
    const now = new Date().toISOString();
    const transferGroupId = `tgrp_${crypto.randomUUID().slice(0, 8)}`;
    const entries: StoredLedgerEntry[] = [
      {
        id: `led_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: input.workspaceId,
        accountId: source.id,
        type: 'TRANSFER',
        amountCents: -input.amountCents,
        description,
        createdById: userId,
        createdAt: now,
        occurredAt,
        categoryId: null,
        status,
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId,
        externalId: null,
        importHash: null,
        attachmentRef: null,
      },
      {
        id: `led_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: input.workspaceId,
        accountId: destination.id,
        type: 'TRANSFER',
        amountCents: input.amountCents,
        description,
        createdById: userId,
        createdAt: now,
        occurredAt,
        categoryId: null,
        status,
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId,
        externalId: null,
        importHash: null,
        attachmentRef: null,
      },
    ];
    this.ledger.push(...entries);
    source.currentBalanceCents -= input.amountCents;
    destination.currentBalanceCents += input.amountCents;
    return {
      transferGroupId,
      entries: entries.map((entry) => this.toLedgerDTO(entry)),
    };
  }

  async updateLedgerEntry(
    entryId: string,
    workspaceId: string,
    userId: string,
    input: UpdateLedgerEntryInput
  ): Promise<LedgerEntryDTO> {
    const existing = this.ledger.find(
      (entry) => entry.id === entryId && entry.workspaceId === workspaceId
    );
    if (!existing) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');
    if (existing.status === 'VOID') {
      throw new RepositoryError('VALIDATION', 'Voided ledger entries cannot be edited');
    }
    const oldAccount = this.requireWritableAccount(existing.accountId, workspaceId, userId, true);
    const newAccountId = input.accountId ?? existing.accountId;
    const newAccount =
      newAccountId === oldAccount.id
        ? oldAccount
        : this.requireWritableAccount(newAccountId, workspaceId, userId);

    const newAmount =
      input.amountCents !== undefined ? assertSafeCents(input.amountCents, 'amountCents') : existing.amountCents;
    if (input.amountCents !== undefined && newAmount === 0) {
      throw new RepositoryError('VALIDATION', 'Transaction amount must be non-zero');
    }
    if (existing.installmentPlanId && newAccountId !== existing.accountId) {
      throw new RepositoryError(
        'VALIDATION',
        'A single installment cannot move to another account; void and recreate the plan'
      );
    }
    const newOccurredAt =
      input.occurredAt !== undefined ? coerceOccurredAt(input.occurredAt) : existing.occurredAt;
    if (
      existing.transferGroupId &&
      (newAccountId !== existing.accountId ||
        newAmount !== existing.amountCents ||
        new Date(newOccurredAt).getTime() !== new Date(existing.occurredAt).getTime())
    ) {
      throw new RepositoryError(
        'VALIDATION',
        'Transfer amount, account, and date must be changed by voiding and recreating the transfer'
      );
    }
    const description =
      input.description !== undefined ? input.description.trim() : existing.description;
    if (!description) throw new RepositoryError('VALIDATION', 'Description is required');

    let categoryId = existing.categoryId;
    if (input.categoryId !== undefined) {
      if (input.categoryId === null) {
        categoryId = null;
      } else {
        const candidate = input.categoryId.trim();
        if (!candidate) throw new RepositoryError('VALIDATION', 'categoryId cannot be empty');
        this.requireCategory(workspaceId, candidate);
        categoryId = candidate;
      }
    }
    const status: LedgerEditableStatus = input.status ?? existing.status;
    if (status !== 'CLEARED' && status !== 'PENDING') {
      throw new RepositoryError('VALIDATION', 'Status must be CLEARED or PENDING');
    }
    const attachmentRef =
      input.attachmentRef !== undefined
        ? input.attachmentRef?.trim() || null
        : existing.attachmentRef;

    if (newAccount.id === oldAccount.id) {
      oldAccount.currentBalanceCents += newAmount - existing.amountCents;
    } else {
      oldAccount.currentBalanceCents -= existing.amountCents;
      newAccount.currentBalanceCents += newAmount;
    }

    if (existing.installmentPlanId && newAmount !== existing.amountCents) {
      const plan = this.installmentPlans.find((candidate) => candidate.id === existing.installmentPlanId);
      if (plan) plan.totalAmountCents += newAmount - existing.amountCents;
    }

    existing.accountId = newAccount.id;
    if (existing.type === 'INCOME' || existing.type === 'EXPENSE') {
      existing.type = newAmount > 0 ? 'INCOME' : 'EXPENSE';
    }
    existing.amountCents = newAmount;
    existing.description = description;
    existing.categoryId = categoryId;
    existing.status = status;
    existing.occurredAt = newOccurredAt;
    existing.attachmentRef = attachmentRef;
    if (categoryId && (input.categoryId !== undefined || input.description !== undefined)) {
      this.upsertPayeeRule(workspaceId, description, categoryId);
    }
    return this.toLedgerDTO(existing);
  }

  async voidLedgerEntry(
    entryId: string,
    workspaceId: string,
    userId: string
  ): Promise<LedgerEntryDTO> {
    const existing = this.ledger.find(
      (entry) => entry.id === entryId && entry.workspaceId === workspaceId
    );
    if (!existing) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');
    const entriesToVoid = existing.transferGroupId
      ? this.ledger.filter(
          (entry) =>
            entry.workspaceId === workspaceId && entry.transferGroupId === existing.transferGroupId
        )
      : [existing];
    const active = entriesToVoid.filter((entry) => entry.status !== 'VOID');
    for (const entry of active) {
      this.requireWritableAccount(entry.accountId, workspaceId, userId, true);
    }
    for (const entry of active) {
      const account = this.accounts.find((candidate) => candidate.id === entry.accountId)!;
      account.currentBalanceCents -= entry.amountCents;
      entry.status = 'VOID';
    }
    return this.toLedgerDTO(existing);
  }

  async suggestCategory(
    workspaceId: string,
    userId: string,
    description: string
  ): Promise<CategorySuggestionDTO | null> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return null;
    const context = this.predictionContext(workspaceId);
    return suggestCategoryFromHistory(
      description,
      context.categories,
      context.rules,
      context.training
    );
  }

  async learnPayeeRule(
    workspaceId: string,
    description: string,
    categoryId: string
  ): Promise<PayeeRuleDTO | null> {
    return this.upsertPayeeRule(workspaceId, description, categoryId);
  }

  async previewImport(
    workspaceId: string,
    userId: string,
    accountId: string,
    rows: readonly ParsedStatementRow[]
  ): Promise<ImportPreviewResult> {
    if (!(await this.getAccount(accountId, workspaceId, userId))) {
      throw new RepositoryError('NOT_FOUND', 'Account not found');
    }
    if (rows.length === 0) {
      return { accountId, rows: [], summary: { totalRows: 0, duplicateRows: 0, newRows: 0 } };
    }
    const normalizedRows = rows.map((row) => {
      const normalizedDescription = normalizeMerchant(row.description);
      const externalId = row.externalId?.trim() || null;
      return {
        row,
        normalizedDescription,
        externalId,
        importHash: computeImportHash(
          accountId,
          row.occurredDateISO,
          row.amountCents,
          normalizedDescription,
          externalId
        ),
      };
    });
    const signatures = this.readImportSignatures(accountId);
    const context = this.predictionContext(workspaceId);
    const previewRows: ImportPreviewRow[] = normalizedRows.map((item) => {
      let duplicateReason: ImportPreviewRow['duplicateReason'] = null;
      if (signatures.hashes.has(item.importHash)) {
        duplicateReason = 'IMPORT_HASH';
      } else if (
        this.hasExternalSignature(
          signatures.external,
          item.externalId,
          item.row.amountCents,
          item.row.occurredDateISO
        )
      ) {
        duplicateReason = 'EXTERNAL_ID';
      }
      const suggestion = suggestCategoryFromHistory(
        item.row.description,
        context.categories,
        context.rules,
        context.training
      );
      return {
        ...item.row,
        externalId: item.externalId,
        normalizedDescription: item.normalizedDescription,
        importHash: item.importHash,
        isDuplicate: duplicateReason !== null,
        duplicateReason,
        categoryId: suggestion?.categoryId ?? null,
        categoryName: suggestion?.categoryName ?? null,
        suggestion,
        selected: duplicateReason === null,
      };
    });
    const duplicateRows = previewRows.filter((row) => row.isDuplicate).length;
    return {
      accountId,
      rows: previewRows,
      summary: {
        totalRows: previewRows.length,
        duplicateRows,
        newRows: previewRows.length - duplicateRows,
      },
    };
  }

  async commitImport(userId: string, input: CommitImportInput): Promise<CommitImportResult> {
    const prepared = input.rows.map((row, index) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.occurredDateISO)) {
        throw new RepositoryError('VALIDATION', `Row ${index + 1}: occurredDateISO must be YYYY-MM-DD`);
      }
      coerceOccurredAt(row.occurredDateISO);
      if (!Number.isSafeInteger(row.amountCents)) {
        throw new RepositoryError('VALIDATION', `Row ${index + 1}: amountCents must be a safe integer`);
      }
      const description = row.description.trim();
      if (!description) {
        throw new RepositoryError('VALIDATION', `Row ${index + 1}: description is required`);
      }
      const externalId = row.externalId?.trim() || null;
      const normalizedDescription = normalizeMerchant(description);
      const categoryId = row.categoryId == null ? null : row.categoryId.trim() || null;
      if (row.categoryId != null && categoryId === null) {
        throw new RepositoryError('VALIDATION', `Row ${index + 1}: categoryId cannot be empty`);
      }
      return {
        occurredDateISO: row.occurredDateISO,
        description,
        amountCents: row.amountCents,
        externalId,
        normalizedDescription,
        categoryId,
        importHash: computeImportHash(
          input.accountId,
          row.occurredDateISO,
          row.amountCents,
          normalizedDescription,
          externalId
        ),
      };
    });
    const account = this.requireWritableAccount(input.accountId, input.workspaceId, userId);
    for (const [index, row] of prepared.entries()) {
      if (row.categoryId) {
        try {
          this.requireCategory(input.workspaceId, row.categoryId);
        } catch (error) {
          if (error instanceof RepositoryError) {
            throw new RepositoryError('VALIDATION', `Row ${index + 1}: ${error.message}`);
          }
          throw error;
        }
      }
    }
    if (prepared.length === 0) {
      return { importedCount: 0, skippedDuplicateCount: 0, totalAmountCents: 0, entries: [] };
    }

    const signatures = this.readImportSignatures(input.accountId);
    const now = new Date().toISOString();
    const created: StoredLedgerEntry[] = [];
    for (const row of prepared) {
      const duplicate =
        signatures.hashes.has(row.importHash) ||
        this.hasExternalSignature(
          signatures.external,
          row.externalId,
          row.amountCents,
          row.occurredDateISO
        );
      if (duplicate) continue;
      created.push({
        id: `led_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: input.workspaceId,
        accountId: account.id,
        type: row.amountCents >= 0 ? 'INCOME' : 'EXPENSE',
        amountCents: row.amountCents,
        description: row.description,
        createdById: userId,
        createdAt: now,
        occurredAt: occurredAtForDate(row.occurredDateISO),
        categoryId: row.categoryId,
        status: 'CLEARED',
        installmentPlanId: null,
        installmentIndex: null,
        installmentTotal: null,
        transferGroupId: null,
        externalId: row.externalId,
        importHash: row.importHash,
        attachmentRef: null,
      });
      signatures.hashes.add(row.importHash);
      if (row.externalId) {
        const list = signatures.external.get(row.externalId) ?? [];
        list.push({ amountCents: row.amountCents, dateISO: row.occurredDateISO });
        signatures.external.set(row.externalId, list);
      }
    }

    const totalAmountCents = created.reduce((sum, entry) => sum + entry.amountCents, 0);
    assertSafeCents(totalAmountCents, 'totalAmountCents');
    if (created.length > 0) {
      this.ledger.push(...created);
      account.currentBalanceCents += totalAmountCents;
      for (const entry of created) {
        if (entry.categoryId) {
          this.upsertPayeeRule(input.workspaceId, entry.description, entry.categoryId);
        }
      }
    }
    return {
      importedCount: created.length,
      skippedDuplicateCount: prepared.length - created.length,
      totalAmountCents,
      entries: created.map((entry) => this.toLedgerDTO(entry)),
    };
  }
}
