import crypto from 'node:crypto';
import { DEFAULT_CATEGORIES } from '../db/default-categories.js';
import type {
  AccountType,
  CategoryKind,
  LedgerEntryStatus,
  LedgerEntryType,
  RecurringRuleKind,
  WorkspaceRole,
} from '../db/schema.js';
import {
  normalizeMerchant,
  suggestCategoryFromHistory,
  type CategorizedDescription,
} from '../domain/categorizer.js';
import {
  assertSafeCents,
  clampCycleDay,
  computeReconciliationDiff,
  computeWorkspaceSummary,
  validateInitialBalance,
} from '../domain/finance.js';
import { computeImportHash } from '../domain/importer/hash.js';
import type { ParsedStatementRow } from '../domain/importer/types.js';
import {
  computeInstallmentDates,
  splitInstallmentsCents,
} from '../domain/installments.js';
import {
  addMonths,
  isValidMonthKey,
  validateProjectionScenarioFields,
  type MonthlyOverride,
} from '../domain/projection.js';
import type {
  AccountDTO,
  BudgetStatusDTO,
  CategoryDTO,
  CategorySuggestionDTO,
  CommitImportInput,
  CommitImportResult,
  CreateAccountInput,
  CreateCategoryInput,
  CreateEnvelopeInput,
  CreateLedgerEntryInput,
  CreateLedgerEntryResult,
  CreateRecurringRuleInput,
  CreateTransferInput,
  CreateTransferResult,
  CreateWorkspaceInput,
  CopyBudgetsResult,
  CopyPreviousBudgetsInput,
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
  MonthOverrides,
  PayRecurringRuleResult,
  PayeeRuleDTO,
  ProjectionContextDTO,
  ProjectionScenarioDTO,
  ReconcileCheckInput,
  RecurringRuleDTO,
  RecurringRuleWithStatusDTO,
  SaveProjectionScenarioInput,
  UpdateAccountInput,
  UpdateEnvelopeInput,
  UpdateLedgerEntryInput,
  UpdateProjectionScenarioInput,
  UpdateRecurringRuleInput,
  UpsertBudgetInput,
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
  recurringRuleId?: string | null;
  recurringMonth?: string | null;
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

interface StoredBudget {
  id: string;
  workspaceId: string;
  categoryId: string;
  monthKey: string;
  limitCents: number;
  createdAt: string;
  updatedAt: string;
}

interface StoredRecurringRule {
  id: string;
  workspaceId: string;
  accountId: string;
  categoryId: string | null;
  name: string;
  kind: RecurringRuleKind;
  amountCents: number;
  dueDay: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface StoredProjectionScenario {
  id: string;
  workspaceId: string;
  name: string;
  syncAccounts: boolean;
  startingCashCents: number;
  monthlyEarningsCents: number;
  monthlySpendingCents: number;
  earningsDeltaCents: number;
  spendingDeltaCents: number;
  oneTimeShockCents: number;
  shockMonth: string | null;
  overrides: MonthOverrides;
  createdAt: string;
  updatedAt: string;
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function cloneOverrides(overrides?: MonthOverrides): MonthOverrides {
  return JSON.parse(JSON.stringify(overrides ?? {})) as MonthOverrides;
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
  private monthlyBudgets: StoredBudget[] = [];
  private recurringRules: StoredRecurringRule[] = [];
  private projectionScenarios: StoredProjectionScenario[] = [];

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

    this.seedPart3Demo(now);
  }

  private seedPart3Demo(now: string): void {
    const workspaceId = 'ws_personal';
    this.recurringRules.push(
      {
        id: 'rec_salario',
        workspaceId,
        accountId: 'acc_nubank_cc',
        categoryId: 'cat_personal_renda',
        name: 'Salário',
        kind: 'INCOME',
        amountCents: 500000,
        dueDay: 5,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'rec_aluguel',
        workspaceId,
        accountId: 'acc_nubank_cc',
        categoryId: 'cat_personal_moradia',
        name: 'Aluguel',
        kind: 'EXPENSE',
        amountCents: 180000,
        dueDay: 10,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'rec_internet',
        workspaceId,
        accountId: 'acc_nubank_cc',
        categoryId: 'cat_personal_moradia',
        name: 'Internet Fibra',
        kind: 'EXPENSE',
        amountCents: 12990,
        dueDay: 15,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'rec_streaming',
        workspaceId,
        accountId: 'acc_nubank_uv',
        categoryId: 'cat_personal_lazer',
        name: 'Assinaturas de Streaming',
        kind: 'EXPENSE',
        amountCents: 5590,
        dueDay: 20,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }
    );

    const monthKey = now.slice(0, 7);
    this.monthlyBudgets.push(
      {
        id: 'bud_alimentacao',
        workspaceId,
        categoryId: 'cat_personal_alimentacao',
        monthKey,
        limitCents: 150000,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'bud_lazer',
        workspaceId,
        categoryId: 'cat_personal_lazer',
        monthKey,
        limitCents: 50000,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'bud_transporte',
        workspaceId,
        categoryId: 'cat_personal_transporte',
        monthKey,
        limitCents: 40000,
        createdAt: now,
        updatedAt: now,
      }
    );

    this.projectionScenarios.push(
      {
        id: 'scn_base',
        workspaceId,
        name: 'Cenário Base',
        syncAccounts: true,
        startingCashCents: 0,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 0,
        earningsDeltaCents: 0,
        spendingDeltaCents: 0,
        oneTimeShockCents: 0,
        shockMonth: null,
        overrides: {},
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'scn_spend_400',
        workspaceId,
        name: 'Gasto +400/mês',
        syncAccounts: true,
        startingCashCents: 0,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 0,
        earningsDeltaCents: 0,
        spendingDeltaCents: 40000,
        oneTimeShockCents: 0,
        shockMonth: null,
        overrides: {},
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'scn_buy_car',
        workspaceId,
        name: 'Comprar Carro',
        syncAccounts: true,
        startingCashCents: 0,
        monthlyEarningsCents: 0,
        monthlySpendingCents: 0,
        earningsDeltaCents: 0,
        spendingDeltaCents: 0,
        oneTimeShockCents: 5000000,
        shockMonth: addMonths(monthKey, 3),
        overrides: {},
        createdAt: now,
        updatedAt: now,
      }
    );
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
      recurringRuleId: entry.recurringRuleId ?? null,
      recurringMonth: entry.recurringMonth ?? null,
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

  // -------------------------------------------------------------------------
  // Part 3 — Monthly budgets
  // -------------------------------------------------------------------------

  private validateMonthKey(monthKey: string, label = 'monthKey'): void {
    if (!isValidMonthKey(monthKey)) {
      throw new RepositoryError('VALIDATION', `${label} must use YYYY-MM format`);
    }
  }

  private budgetStatuses(workspaceId: string, monthKey: string): BudgetStatusDTO[] {
    const spentByCategory = new Map<string, number>();
    for (const entry of this.ledger) {
      if (
        entry.workspaceId !== workspaceId ||
        entry.type !== 'EXPENSE' ||
        entry.status === 'VOID' ||
        !entry.categoryId ||
        entry.occurredAt.slice(0, 7) !== monthKey
      ) {
        continue;
      }
      spentByCategory.set(
        entry.categoryId,
        (spentByCategory.get(entry.categoryId) ?? 0) + Math.abs(entry.amountCents)
      );
    }

    return this.categories
      .filter((category) => category.workspaceId === workspaceId && category.kind === 'EXPENSE')
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
      .map((category) => {
        const budget =
          this.monthlyBudgets.find(
            (candidate) =>
              candidate.workspaceId === workspaceId &&
              candidate.categoryId === category.id &&
              candidate.monthKey === monthKey
          ) ?? null;
        const spentCents = spentByCategory.get(category.id) ?? 0;
        return {
          categoryId: category.id,
          categoryName: category.name,
          categoryColor: category.color,
          monthKey,
          budgetId: budget?.id ?? null,
          limitCents: budget?.limitCents ?? null,
          spentCents,
          remainingCents: budget ? budget.limitCents - spentCents : null,
        };
      });
  }

  async listBudgets(
    workspaceId: string,
    userId: string,
    monthKey: string
  ): Promise<BudgetStatusDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    this.validateMonthKey(monthKey);
    return this.budgetStatuses(workspaceId, monthKey);
  }

  async upsertBudget(
    workspaceId: string,
    userId: string,
    input: UpsertBudgetInput
  ): Promise<BudgetStatusDTO> {
    this.requireWorkspaceMember(workspaceId, userId);
    this.validateMonthKey(input.monthKey);
    const category = this.categories.find(
      (candidate) => candidate.id === input.categoryId && candidate.workspaceId === workspaceId
    );
    if (!category) throw new RepositoryError('VALIDATION', 'Category not found in active workspace');
    if (category.kind !== 'EXPENSE') {
      throw new RepositoryError('VALIDATION', 'Budgets can only target EXPENSE categories');
    }
    try {
      assertSafeCents(input.limitCents, 'limitCents');
    } catch (err) {
      throw new RepositoryError('VALIDATION', (err as Error).message);
    }
    if (input.limitCents < 0) {
      throw new RepositoryError('VALIDATION', 'limitCents must be non-negative');
    }

    const now = new Date().toISOString();
    const existing = this.monthlyBudgets.find(
      (candidate) =>
        candidate.workspaceId === workspaceId &&
        candidate.categoryId === input.categoryId &&
        candidate.monthKey === input.monthKey
    );
    if (existing) {
      existing.limitCents = input.limitCents;
      existing.updatedAt = now;
    } else {
      this.monthlyBudgets.push({
        id: `bud_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        categoryId: input.categoryId,
        monthKey: input.monthKey,
        limitCents: input.limitCents,
        createdAt: now,
        updatedAt: now,
      });
    }
    const updated = this.budgetStatuses(workspaceId, input.monthKey).find(
      (status) => status.categoryId === input.categoryId
    );
    if (!updated) throw new RepositoryError('VALIDATION', 'Category not found in active workspace');
    return updated;
  }

  async copyBudgetsFromPreviousMonth(
    workspaceId: string,
    userId: string,
    input: CopyPreviousBudgetsInput
  ): Promise<CopyBudgetsResult> {
    this.requireWorkspaceMember(workspaceId, userId);
    this.validateMonthKey(input.monthKey);
    const sourceMonthKey = addMonths(input.monthKey, -1);
    const source = this.monthlyBudgets.filter(
      (budget) => budget.workspaceId === workspaceId && budget.monthKey === sourceMonthKey
    );
    const now = new Date().toISOString();
    let copiedCount = 0;

    for (const sourceBudget of source) {
      const categoryExists = this.categories.some(
        (category) =>
          category.id === sourceBudget.categoryId && category.workspaceId === workspaceId
      );
      if (!categoryExists) continue;
      const existing = this.monthlyBudgets.find(
        (candidate) =>
          candidate.workspaceId === workspaceId &&
          candidate.categoryId === sourceBudget.categoryId &&
          candidate.monthKey === input.monthKey
      );
      if (existing) {
        if (input.overwrite) {
          existing.limitCents = sourceBudget.limitCents;
          existing.updatedAt = now;
          copiedCount += 1;
        }
        continue;
      }
      this.monthlyBudgets.push({
        id: `bud_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        categoryId: sourceBudget.categoryId,
        monthKey: input.monthKey,
        limitCents: sourceBudget.limitCents,
        createdAt: now,
        updatedAt: now,
      });
      copiedCount += 1;
    }

    return { monthKey: input.monthKey, sourceMonthKey, copiedCount };
  }

  // -------------------------------------------------------------------------
  // Part 3 — Recurring rules
  // -------------------------------------------------------------------------

  private toRecurringRuleDTO(rule: StoredRecurringRule): RecurringRuleDTO {
    return {
      ...rule,
      accountName: this.accounts.find((account) => account.id === rule.accountId)?.name ?? 'Conta',
      categoryName: rule.categoryId
        ? this.categories.find((category) => category.id === rule.categoryId)?.name ?? null
        : null,
    };
  }

  private toRecurringRuleWithStatus(
    rule: StoredRecurringRule,
    monthKey: string
  ): RecurringRuleWithStatusDTO {
    const paidEntry = this.ledger.find(
      (entry) =>
        entry.workspaceId === rule.workspaceId &&
        entry.recurringRuleId === rule.id &&
        entry.recurringMonth === monthKey &&
        entry.status !== 'VOID'
    );
    const year = Number(monthKey.slice(0, 4));
    const monthIndex = Number(monthKey.slice(5, 7)) - 1;
    const dueDay = clampCycleDay(rule.dueDay, year, monthIndex);
    return {
      ...this.toRecurringRuleDTO(rule),
      monthKey,
      dueDate: `${monthKey}-${String(dueDay).padStart(2, '0')}`,
      paid: Boolean(paidEntry),
      paidEntryId: paidEntry?.id ?? null,
    };
  }

  private assertRecurringAmount(amountCents: number): void {
    try {
      assertSafeCents(amountCents, 'amountCents');
    } catch (err) {
      throw new RepositoryError('VALIDATION', (err as Error).message);
    }
    if (amountCents <= 0) {
      throw new RepositoryError('VALIDATION', 'amountCents must be positive');
    }
  }

  private assertDueDay(dueDay: number): void {
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
      throw new RepositoryError('VALIDATION', 'dueDay must be an integer between 1 and 31');
    }
  }

  async listRecurringRules(
    workspaceId: string,
    userId: string,
    monthKey?: string
  ): Promise<RecurringRuleWithStatusDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    const month = monthKey ?? currentMonthKey();
    this.validateMonthKey(month);
    return this.recurringRules
      .filter((rule) => rule.workspaceId === workspaceId)
      .sort(
        (left, right) =>
          left.dueDay - right.dueDay ||
          left.name.localeCompare(right.name, 'pt-BR') ||
          left.id.localeCompare(right.id)
      )
      .map((rule) => this.toRecurringRuleWithStatus(rule, month));
  }

  async createRecurringRule(
    workspaceId: string,
    userId: string,
    input: CreateRecurringRuleInput
  ): Promise<RecurringRuleDTO> {
    this.requireWorkspaceMember(workspaceId, userId);
    const name = input.name.trim();
    if (!name) throw new RepositoryError('VALIDATION', 'Recurring rule name is required');
    const kind: RecurringRuleKind = input.kind ?? 'EXPENSE';
    if (kind !== 'EXPENSE' && kind !== 'INCOME') {
      throw new RepositoryError('VALIDATION', 'kind must be EXPENSE or INCOME');
    }
    this.assertRecurringAmount(input.amountCents);
    this.assertDueDay(input.dueDay);
    const account = this.requireWritableAccount(input.accountId, workspaceId, userId);
    const categoryId = input.categoryId ?? null;
    if (categoryId) this.requireCategory(workspaceId, categoryId);

    const now = new Date().toISOString();
    const rule: StoredRecurringRule = {
      id: `rec_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      accountId: account.id,
      categoryId,
      name,
      kind,
      amountCents: input.amountCents,
      dueDay: input.dueDay,
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.recurringRules.push(rule);
    return this.toRecurringRuleDTO(rule);
  }

  async updateRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    input: UpdateRecurringRuleInput
  ): Promise<RecurringRuleDTO | null> {
    this.requireWorkspaceMember(workspaceId, userId);
    const rule = this.recurringRules.find(
      (candidate) => candidate.id === ruleId && candidate.workspaceId === workspaceId
    );
    if (!rule) return null;

    if (input.accountId !== undefined) {
      const account = this.requireWritableAccount(input.accountId, workspaceId, userId);
      rule.accountId = account.id;
    }
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new RepositoryError('VALIDATION', 'Recurring rule name is required');
      rule.name = name;
    }
    if (input.kind !== undefined) {
      if (input.kind !== 'EXPENSE' && input.kind !== 'INCOME') {
        throw new RepositoryError('VALIDATION', 'kind must be EXPENSE or INCOME');
      }
      rule.kind = input.kind;
    }
    if (input.amountCents !== undefined) {
      this.assertRecurringAmount(input.amountCents);
      rule.amountCents = input.amountCents;
    }
    if (input.dueDay !== undefined) {
      this.assertDueDay(input.dueDay);
      rule.dueDay = input.dueDay;
    }
    if (input.isActive !== undefined) rule.isActive = input.isActive;
    if (input.categoryId !== undefined) {
      if (input.categoryId === null) {
        rule.categoryId = null;
      } else {
        this.requireCategory(workspaceId, input.categoryId);
        rule.categoryId = input.categoryId;
      }
    }
    rule.updatedAt = new Date().toISOString();
    return this.toRecurringRuleDTO(rule);
  }

  async deleteRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string
  ): Promise<boolean> {
    this.requireWorkspaceMember(workspaceId, userId);
    const index = this.recurringRules.findIndex(
      (rule) => rule.id === ruleId && rule.workspaceId === workspaceId
    );
    if (index < 0) return false;
    this.recurringRules.splice(index, 1);
    // Mirrors the ON DELETE SET NULL foreign key on ledger_entries.
    for (const entry of this.ledger) {
      if (entry.recurringRuleId === ruleId) entry.recurringRuleId = null;
    }
    return true;
  }

  async payRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    monthKey: string
  ): Promise<PayRecurringRuleResult> {
    this.validateMonthKey(monthKey);
    this.requireWorkspaceMember(workspaceId, userId);
    const rule = this.recurringRules.find(
      (candidate) => candidate.id === ruleId && candidate.workspaceId === workspaceId
    );
    if (!rule) throw new RepositoryError('NOT_FOUND', 'Recurring rule not found');
    if (!rule.isActive) throw new RepositoryError('VALIDATION', 'Recurring rule is not active');
    const account = this.requireWritableAccount(rule.accountId, workspaceId, userId);
    if (rule.categoryId) this.requireCategory(workspaceId, rule.categoryId);
    const alreadyPaid = this.ledger.find(
      (entry) =>
        entry.recurringRuleId === rule.id &&
        entry.recurringMonth === monthKey &&
        entry.status !== 'VOID'
    );
    if (alreadyPaid) {
      throw new RepositoryError(
        'CONFLICT',
        `Recurring rule "${rule.name}" is already paid for ${monthKey}`
      );
    }

    const year = Number(monthKey.slice(0, 4));
    const monthIndex = Number(monthKey.slice(5, 7)) - 1;
    const day = clampCycleDay(rule.dueDay, year, monthIndex);
    const occurredAt = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0)).toISOString();
    const signedAmountCents = rule.kind === 'INCOME' ? rule.amountCents : -rule.amountCents;
    const now = new Date().toISOString();

    const entry: StoredLedgerEntry = {
      id: `led_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      accountId: account.id,
      type: rule.kind,
      amountCents: signedAmountCents,
      description: rule.name,
      createdById: userId,
      createdAt: now,
      occurredAt,
      categoryId: rule.categoryId,
      status: 'CLEARED',
      installmentPlanId: null,
      installmentIndex: null,
      installmentTotal: null,
      transferGroupId: null,
      externalId: null,
      importHash: null,
      attachmentRef: null,
      recurringRuleId: rule.id,
      recurringMonth: monthKey,
    };
    this.ledger.push(entry);
    account.currentBalanceCents += signedAmountCents;
    if (rule.categoryId) this.upsertPayeeRule(workspaceId, rule.name, rule.categoryId);

    return {
      entry: this.toLedgerDTO(entry),
      rule: this.toRecurringRuleWithStatus(rule, monthKey),
    };
  }

  // -------------------------------------------------------------------------
  // Part 3 — Projection context & saved scenarios
  // -------------------------------------------------------------------------

  async getProjectionContext(workspaceId: string, userId: string): Promise<ProjectionContextDTO> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) {
      return {
        startingCashCents: 0,
        recurringEarningsCents: 0,
        recurringSpendingCents: 0,
        scheduledInstallmentsByMonth: {},
      };
    }

    const visibleAccounts = await this.listAccounts(workspaceId, userId);
    const accountSummary = computeWorkspaceSummary(visibleAccounts);
    let recurringEarningsCents = 0;
    let recurringSpendingCents = 0;
    for (const rule of this.recurringRules) {
      if (rule.workspaceId !== workspaceId || !rule.isActive) continue;
      if (rule.kind === 'INCOME') recurringEarningsCents += rule.amountCents;
      else recurringSpendingCents += rule.amountCents;
    }

    const installmentsByMonth = new Map<string, number>();
    for (const entry of this.ledger) {
      if (
        entry.workspaceId !== workspaceId ||
        entry.status === 'VOID' ||
        entry.type !== 'EXPENSE' ||
        !entry.installmentPlanId
      ) {
        continue;
      }
      const monthKey = entry.occurredAt.slice(0, 7);
      installmentsByMonth.set(
        monthKey,
        (installmentsByMonth.get(monthKey) ?? 0) + Math.abs(entry.amountCents)
      );
    }
    const scheduledInstallmentsByMonth: Record<string, number> = {};
    for (const monthKey of [...installmentsByMonth.keys()].sort()) {
      scheduledInstallmentsByMonth[monthKey] = installmentsByMonth.get(monthKey)!;
    }

    try {
      assertSafeCents(recurringEarningsCents, 'recurringEarningsCents');
      assertSafeCents(recurringSpendingCents, 'recurringSpendingCents');
      for (const cents of Object.values(scheduledInstallmentsByMonth)) {
        assertSafeCents(cents, 'scheduledInstallmentsByMonth');
      }
    } catch (err) {
      throw new RepositoryError('VALIDATION', (err as Error).message);
    }

    return {
      startingCashCents: accountSummary.liquidCashCents - accountSummary.creditDebtCents,
      recurringEarningsCents,
      recurringSpendingCents,
      scheduledInstallmentsByMonth,
    };
  }

  private validateScenarioPatch(input: UpdateProjectionScenarioInput): void {
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new RepositoryError('VALIDATION', 'Scenario name is required');
      if (name.length > 100) throw new RepositoryError('VALIDATION', 'Scenario name is too long');
    }
    if (input.syncAccounts !== undefined && typeof input.syncAccounts !== 'boolean') {
      throw new RepositoryError('VALIDATION', 'syncAccounts must be a boolean');
    }
    try {
      validateProjectionScenarioFields(input);
    } catch (err) {
      throw new RepositoryError('VALIDATION', (err as Error).message);
    }
  }

  private applyScenarioPatch(
    scenario: StoredProjectionScenario,
    input: UpdateProjectionScenarioInput
  ): void {
    if (input.name !== undefined) scenario.name = input.name.trim();
    if (input.syncAccounts !== undefined) scenario.syncAccounts = input.syncAccounts;
    if (input.startingCashCents !== undefined) scenario.startingCashCents = input.startingCashCents;
    if (input.monthlyEarningsCents !== undefined) {
      scenario.monthlyEarningsCents = input.monthlyEarningsCents;
    }
    if (input.monthlySpendingCents !== undefined) {
      scenario.monthlySpendingCents = input.monthlySpendingCents;
    }
    if (input.earningsDeltaCents !== undefined) scenario.earningsDeltaCents = input.earningsDeltaCents;
    if (input.spendingDeltaCents !== undefined) scenario.spendingDeltaCents = input.spendingDeltaCents;
    if (input.oneTimeShockCents !== undefined) scenario.oneTimeShockCents = input.oneTimeShockCents;
    if (input.shockMonth !== undefined) scenario.shockMonth = input.shockMonth;
    if (input.overrides !== undefined) scenario.overrides = cloneOverrides(input.overrides);
  }

  private toProjectionScenarioDTO(scenario: StoredProjectionScenario): ProjectionScenarioDTO {
    return { ...scenario, overrides: cloneOverrides(scenario.overrides) };
  }

  async listProjectionScenarios(
    workspaceId: string,
    userId: string
  ): Promise<ProjectionScenarioDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    return this.projectionScenarios
      .filter((scenario) => scenario.workspaceId === workspaceId)
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.name.localeCompare(right.name, 'pt-BR') ||
          left.id.localeCompare(right.id)
      )
      .map((scenario) => this.toProjectionScenarioDTO(scenario));
  }

  async createProjectionScenario(
    workspaceId: string,
    userId: string,
    input: SaveProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO> {
    this.requireWorkspaceMember(workspaceId, userId);
    this.validateScenarioPatch(input);
    const name = (input.name ?? '').trim();
    if (!name) throw new RepositoryError('VALIDATION', 'Scenario name is required');
    const now = new Date().toISOString();
    const existing = this.projectionScenarios.find(
      (scenario) => scenario.workspaceId === workspaceId && scenario.name === name
    );
    if (existing) {
      this.applyScenarioPatch(existing, input);
      existing.updatedAt = now;
      return this.toProjectionScenarioDTO(existing);
    }

    const scenario: StoredProjectionScenario = {
      id: `scn_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId,
      name,
      syncAccounts: input.syncAccounts ?? true,
      startingCashCents: input.startingCashCents ?? 0,
      monthlyEarningsCents: input.monthlyEarningsCents ?? 0,
      monthlySpendingCents: input.monthlySpendingCents ?? 0,
      earningsDeltaCents: input.earningsDeltaCents ?? 0,
      spendingDeltaCents: input.spendingDeltaCents ?? 0,
      oneTimeShockCents: input.oneTimeShockCents ?? 0,
      shockMonth: input.shockMonth ?? null,
      overrides: cloneOverrides(input.overrides),
      createdAt: now,
      updatedAt: now,
    };
    this.projectionScenarios.push(scenario);
    return this.toProjectionScenarioDTO(scenario);
  }

  async updateProjectionScenario(
    scenarioId: string,
    workspaceId: string,
    userId: string,
    input: UpdateProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO | null> {
    this.requireWorkspaceMember(workspaceId, userId);
    this.validateScenarioPatch(input);
    const scenario = this.projectionScenarios.find(
      (candidate) => candidate.id === scenarioId && candidate.workspaceId === workspaceId
    );
    if (!scenario) return null;
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (
        this.projectionScenarios.some(
          (candidate) =>
            candidate.id !== scenarioId &&
            candidate.workspaceId === workspaceId &&
            candidate.name === name
        )
      ) {
        throw new RepositoryError('CONFLICT', `A scenario named "${name}" already exists`);
      }
    }
    this.applyScenarioPatch(scenario, input);
    scenario.updatedAt = new Date().toISOString();
    return this.toProjectionScenarioDTO(scenario);
  }

  async deleteProjectionScenario(
    scenarioId: string,
    workspaceId: string,
    userId: string
  ): Promise<boolean> {
    this.requireWorkspaceMember(workspaceId, userId);
    const index = this.projectionScenarios.findIndex(
      (scenario) => scenario.id === scenarioId && scenario.workspaceId === workspaceId
    );
    if (index < 0) return false;
    this.projectionScenarios.splice(index, 1);
    return true;
  }
}
