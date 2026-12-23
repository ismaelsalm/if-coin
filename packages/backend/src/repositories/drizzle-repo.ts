import crypto from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import { DEFAULT_CATEGORIES } from '../db/default-categories.js';
import {
  accountDelegations,
  accounts,
  categories,
  envelopes,
  installmentPlans,
  ledgerEntries,
  monthlyBudgets,
  payeeRules,
  projectionScenarios,
  recurringRules,
  users,
  workspaceMembers,
  workspaces,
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
} from '../domain/projection.js';
import type {
  AccountDTO,
  AccountDelegationDTO,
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

type DbTransaction = Parameters<Parameters<AppDb['transaction']>[0]>[0];
type DbExecutor = AppDb | DbTransaction;
type AccountRow = typeof accounts.$inferSelect;
type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
type InstallmentPlanRow = typeof installmentPlans.$inferSelect;
type PayeeRuleRow = typeof payeeRules.$inferSelect;
type BudgetRow = typeof monthlyBudgets.$inferSelect;
type RecurringRuleRow = typeof recurringRules.$inferSelect;
type ProjectionScenarioRow = typeof projectionScenarios.$inferSelect;

function toLedgerEntryDTO(
  row: LedgerEntryRow,
  accountName: string,
  categoryName: string | null
): LedgerEntryDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    accountId: row.accountId,
    accountName,
    type: row.type,
    amountCents: row.amountCents,
    description: row.description,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    occurredAt: row.occurredAt.toISOString(),
    categoryId: row.categoryId,
    categoryName,
    status: row.status,
    installmentPlanId: row.installmentPlanId,
    installmentIndex: row.installmentIndex,
    installmentTotal: row.installmentTotal,
    transferGroupId: row.transferGroupId,
    externalId: row.externalId,
    importHash: row.importHash,
    attachmentRef: row.attachmentRef,
    recurringRuleId: row.recurringRuleId,
    recurringMonth: row.recurringMonth,
  };
}

function toInstallmentPlanDTO(row: InstallmentPlanRow): InstallmentPlanDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    accountId: row.accountId,
    categoryId: row.categoryId,
    description: row.description,
    totalAmountCents: row.totalAmountCents,
    installmentCount: row.installmentCount,
    startDate: row.startDate,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
  };
}

function toPayeeRuleDTO(row: PayeeRuleRow): PayeeRuleDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    normalizedPattern: row.normalizedPattern,
    displayPayee: row.displayPayee,
    categoryId: row.categoryId,
    hitCount: row.hitCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function coerceOccurredAt(value?: string | Date): Date {
  if (value === undefined) return new Date();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new RepositoryError('VALIDATION', 'Invalid occurredAt date');
    }
    return new Date(value.getTime());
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
    return new Date(`${text}T12:00:00.000Z`);
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    throw new RepositoryError('VALIDATION', `Invalid occurredAt date: ${text}`);
  }
  return parsed;
}

function occurredAtForDate(dateISO: string): Date {
  return new Date(`${dateISO}T12:00:00.000Z`);
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === '23505' || candidate.cause?.code === '23505';
}

function toValidationError(error: unknown): RepositoryError {
  if (error instanceof RepositoryError) return error;
  return new RepositoryError(
    'VALIDATION',
    error instanceof Error ? error.message : 'Invalid input'
  );
}

function assertMonthKey(monthKey: string, label = 'monthKey'): void {
  if (!isValidMonthKey(monthKey)) {
    throw new RepositoryError('VALIDATION', `${label} must use YYYY-MM format`);
  }
}

function monthRangeUtc(monthKey: string): { start: Date; end: Date; year: number; monthIndex: number } {
  const year = Number(monthKey.slice(0, 4));
  const monthIndex = Number(monthKey.slice(5, 7)) - 1;
  return {
    start: new Date(Date.UTC(year, monthIndex, 1)),
    end: new Date(Date.UTC(year, monthIndex + 1, 1)),
    year,
    monthIndex,
  };
}

function currentMonthKeyUtc(): string {
  return new Date().toISOString().slice(0, 7);
}

function cloneOverrides(overrides?: MonthOverrides): MonthOverrides {
  return JSON.parse(JSON.stringify(overrides ?? {})) as MonthOverrides;
}

function parseScenarioOverrides(json: string): MonthOverrides {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as MonthOverrides;
    }
  } catch {
    // Corrupt override payloads degrade to an empty map instead of breaking scenario listing.
  }
  return {};
}

function toBudgetStatusDTO(
  category: { id: string; name: string; color: string | null },
  budget: BudgetRow | null,
  spentCents: number,
  monthKey: string
): BudgetStatusDTO {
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
}

function toRecurringRuleDTO(
  row: RecurringRuleRow,
  accountName: string,
  categoryName: string | null
): RecurringRuleDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    accountId: row.accountId,
    accountName,
    categoryId: row.categoryId,
    categoryName,
    name: row.name,
    kind: row.kind,
    amountCents: row.amountCents,
    dueDay: row.dueDay,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toRecurringRuleWithStatusDTO(
  row: RecurringRuleRow,
  accountName: string,
  categoryName: string | null,
  monthKey: string,
  paidEntryId: string | null
): RecurringRuleWithStatusDTO {
  const { year, monthIndex } = monthRangeUtc(monthKey);
  const dueDay = clampCycleDay(row.dueDay, year, monthIndex);
  return {
    ...toRecurringRuleDTO(row, accountName, categoryName),
    monthKey,
    dueDate: `${monthKey}-${String(dueDay).padStart(2, '0')}`,
    paid: paidEntryId !== null,
    paidEntryId,
  };
}

function toProjectionScenarioDTO(row: ProjectionScenarioRow): ProjectionScenarioDTO {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    syncAccounts: row.syncAccounts,
    startingCashCents: row.startingCashCents,
    monthlyEarningsCents: row.monthlyEarningsCents,
    monthlySpendingCents: row.monthlySpendingCents,
    earningsDeltaCents: row.earningsDeltaCents,
    spendingDeltaCents: row.spendingDeltaCents,
    oneTimeShockCents: row.oneTimeShockCents,
    shockMonth: row.shockMonth,
    overrides: parseScenarioOverrides(row.monthOverridesJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class DrizzleIfcoinRepository implements IfcoinRepository {
  constructor(private readonly db: AppDb) {}

  private async requireWorkspaceAccess(
    executor: DbExecutor,
    workspaceId: string,
    userId: string
  ): Promise<void> {
    const [membership] = await executor
      .select({ id: workspaceMembers.id })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId))
      )
      .limit(1);
    if (!membership) throw new RepositoryError('FORBIDDEN', 'Forbidden workspace access');
  }

  private async requireAccount(
    executor: DbExecutor,
    accountId: string,
    workspaceId: string,
    userId: string,
    options: { write: boolean; allowArchived?: boolean }
  ): Promise<AccountRow> {
    await this.requireWorkspaceAccess(executor, workspaceId, userId);
    const query = executor
      .select()
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .limit(1);
    const [account] = options.write ? await query.for('update') : await query;
    if (!account) throw new RepositoryError('NOT_FOUND', 'Account not found');

    if (account.workspaceId !== workspaceId) {
      const [delegation] = await executor
        .select({ canWrite: accountDelegations.canWrite })
        .from(accountDelegations)
        .where(
          and(
            eq(accountDelegations.accountId, accountId),
            eq(accountDelegations.targetWorkspaceId, workspaceId)
          )
        )
        .limit(1);
      if (!delegation) throw new RepositoryError('NOT_FOUND', 'Account not found');
      if (options.write && !delegation.canWrite) {
        throw new RepositoryError(
          'FORBIDDEN',
          'This delegated account is read-only in the active workspace'
        );
      }
    }

    if (options.write && account.isArchived && !options.allowArchived) {
      throw new RepositoryError('NOT_FOUND', 'Account is archived');
    }
    return account;
  }

  private async requireCategory(
    executor: DbExecutor,
    workspaceId: string,
    categoryId: string
  ): Promise<CategoryDTO> {
    const [row] = await executor
      .select()
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.workspaceId, workspaceId)))
      .limit(1);
    if (!row) throw new RepositoryError('VALIDATION', 'Category not found in active workspace');
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      kind: row.kind,
      color: row.color,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async ledgerEntriesByIds(ids: string[], workspaceId: string): Promise<LedgerEntryDTO[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ entry: ledgerEntries, accountName: accounts.name, categoryName: categories.name })
      .from(ledgerEntries)
      .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
      .leftJoin(categories, eq(ledgerEntries.categoryId, categories.id))
      .where(and(eq(ledgerEntries.workspaceId, workspaceId), inArray(ledgerEntries.id, ids)));
    const byId = new Map(
      rows.map((row) => [row.entry.id, toLedgerEntryDTO(row.entry, row.accountName, row.categoryName)])
    );
    return ids.map((id) => byId.get(id)).filter((entry): entry is LedgerEntryDTO => Boolean(entry));
  }

  private async upsertPayeeRule(
    executor: DbExecutor,
    workspaceId: string,
    description: string,
    categoryId: string
  ): Promise<PayeeRuleDTO | null> {
    const normalizedPattern = normalizeMerchant(description);
    if (!normalizedPattern) return null;
    await this.requireCategory(executor, workspaceId, categoryId);

    const displayPayee = description.trim().slice(0, 500) || normalizedPattern;
    const [row] = await executor
      .insert(payeeRules)
      .values({
        id: `rule_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        normalizedPattern,
        displayPayee,
        categoryId,
      })
      .onConflictDoUpdate({
        target: [payeeRules.workspaceId, payeeRules.normalizedPattern],
        set: {
          displayPayee,
          categoryId,
          hitCount: sql`${payeeRules.hitCount} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning();
    return toPayeeRuleDTO(row);
  }

  private async predictionContext(executor: DbExecutor, workspaceId: string): Promise<{
    categories: { id: string; name: string }[];
    rules: { normalizedPattern: string; categoryId: string; hitCount: number }[];
    training: CategorizedDescription[];
  }> {
    const [categoryRows, ruleRows, trainingRows] = await Promise.all([
      executor
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.workspaceId, workspaceId)),
      executor
        .select({
          normalizedPattern: payeeRules.normalizedPattern,
          categoryId: payeeRules.categoryId,
          hitCount: payeeRules.hitCount,
        })
        .from(payeeRules)
        .where(eq(payeeRules.workspaceId, workspaceId)),
      executor
        .select({
          description: ledgerEntries.description,
          categoryId: ledgerEntries.categoryId,
        })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.workspaceId, workspaceId),
            ne(ledgerEntries.status, 'VOID'),
            isNotNull(ledgerEntries.categoryId)
          )
        ),
    ]);
    return { categories: categoryRows, rules: ruleRows, training: trainingRows };
  }

  private async suggestWithExecutor(
    executor: DbExecutor,
    workspaceId: string,
    description: string
  ): Promise<CategorySuggestionDTO | null> {
    const context = await this.predictionContext(executor, workspaceId);
    return suggestCategoryFromHistory(
      description,
      context.categories,
      context.rules,
      context.training
    );
  }

  private async readImportSignatures(
    executor: DbExecutor,
    accountId: string,
    importHashes: string[],
    externalIds: string[]
  ): Promise<{
    hashes: Set<string>;
    external: Map<string, { amountCents: number; dateISO: string }[]>;
  }> {
    const externalCondition =
      externalIds.length > 0 ? inArray(ledgerEntries.externalId, externalIds) : undefined;
    const condition = externalCondition
      ? or(inArray(ledgerEntries.importHash, importHashes), externalCondition)
      : inArray(ledgerEntries.importHash, importHashes);
    const rows = await executor
      .select({
        importHash: ledgerEntries.importHash,
        externalId: ledgerEntries.externalId,
        amountCents: ledgerEntries.amountCents,
        occurredAt: ledgerEntries.occurredAt,
      })
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.accountId, accountId), condition));

    const hashes = new Set<string>();
    const external = new Map<string, { amountCents: number; dateISO: string }[]>();
    for (const row of rows) {
      if (row.importHash) hashes.add(row.importHash);
      if (row.externalId) {
        const signatures = external.get(row.externalId) ?? [];
        signatures.push({
          amountCents: row.amountCents,
          dateISO: row.occurredAt.toISOString().slice(0, 10),
        });
        external.set(row.externalId, signatures);
      }
    }
    return { hashes, external };
  }

  private isExternalSignatureDuplicate(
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

      await tx.insert(categories).values(
        DEFAULT_CATEGORIES.map((category) => ({
          id: `cat_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: ws.id,
          name: category.name,
          kind: category.kind,
        }))
      );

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
    const result = await this.queryLedger(workspaceId, userId);
    return result.entries.slice(0, limit);
  }

  async listCategories(workspaceId: string, userId: string): Promise<CategoryDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    const rows = await this.db
      .select()
      .from(categories)
      .where(eq(categories.workspaceId, workspaceId))
      .orderBy(asc(categories.name));
    return rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      kind: row.kind,
      color: row.color,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createCategory(
    workspaceId: string,
    userId: string,
    input: CreateCategoryInput
  ): Promise<CategoryDTO> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    const name = input.name.trim();
    if (!name) throw new RepositoryError('VALIDATION', 'Category name is required');
    try {
      const [created] = await this.db
        .insert(categories)
        .values({
          id: `cat_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId,
          name,
          kind: input.kind ?? 'EXPENSE',
          color: input.color?.trim() || null,
        })
        .returning();
      return {
        id: created.id,
        workspaceId: created.workspaceId,
        name: created.name,
        kind: created.kind,
        color: created.color,
        createdAt: created.createdAt.toISOString(),
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RepositoryError('CONFLICT', `Category "${name}" already exists`);
      }
      throw error;
    }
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
    if (visibleAccounts.length === 0) return empty;

    const predicates: SQL[] = [
      eq(ledgerEntries.workspaceId, workspaceId),
      inArray(ledgerEntries.accountId, visibleAccounts.map((account) => account.id)),
    ];

    if (filters.month !== undefined) {
      const monthMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(filters.month);
      if (!monthMatch) {
        throw new RepositoryError('VALIDATION', 'month must use YYYY-MM format');
      }
      const year = Number(monthMatch[1]);
      const monthIndex = Number(monthMatch[2]) - 1;
      predicates.push(gte(ledgerEntries.occurredAt, new Date(Date.UTC(year, monthIndex, 1))));
      predicates.push(lt(ledgerEntries.occurredAt, new Date(Date.UTC(year, monthIndex + 1, 1))));
    }
    if (filters.accountId) predicates.push(eq(ledgerEntries.accountId, filters.accountId));
    if (filters.categoryId) predicates.push(eq(ledgerEntries.categoryId, filters.categoryId));
    if (filters.status) {
      predicates.push(eq(ledgerEntries.status, filters.status));
    } else {
      predicates.push(ne(ledgerEntries.status, 'VOID'));
    }
    if (filters.search?.trim()) {
      const escaped = filters.search.trim().replace(/[\\%_]/g, '\\$&');
      predicates.push(ilike(ledgerEntries.description, `%${escaped}%`));
    }

    const rows = await this.db
      .select({
        entry: ledgerEntries,
        accountName: accounts.name,
        categoryName: categories.name,
      })
      .from(ledgerEntries)
      .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
      .leftJoin(categories, eq(ledgerEntries.categoryId, categories.id))
      .where(and(...predicates))
      .orderBy(desc(ledgerEntries.occurredAt), desc(ledgerEntries.createdAt), desc(ledgerEntries.id));

    const entries = rows.map((row) =>
      toLedgerEntryDTO(row.entry, row.accountName, row.categoryName)
    );
    let incomeCents = 0;
    let expenseCents = 0;
    for (const entry of entries) {
      if (entry.amountCents > 0) incomeCents += entry.amountCents;
      if (entry.amountCents < 0) expenseCents += entry.amountCents;
    }
    const totals = { incomeCents, expenseCents, netCents: incomeCents + expenseCents };

    if (!filters.groupInstallments) return { entries, totals, installmentGroups: [] };

    const planIds = [
      ...new Set(
        entries
          .map((entry) => entry.installmentPlanId)
          .filter((id): id is string => id !== null)
      ),
    ];
    if (planIds.length === 0) return { entries, totals, installmentGroups: [] };

    const plans = await this.db
      .select()
      .from(installmentPlans)
      .where(
        and(
          eq(installmentPlans.workspaceId, workspaceId),
          inArray(installmentPlans.id, planIds)
        )
      );
    const planMap = new Map(plans.map((plan) => [plan.id, plan]));
    const groups = new Map<string, InstallmentGroupDTO>();

    for (const entry of entries) {
      if (!entry.installmentPlanId) continue;
      const plan = planMap.get(entry.installmentPlanId);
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

    const occurredAt = coerceOccurredAt(input.occurredAt);
    const purchaseDate = occurredAt.toISOString().slice(0, 10);
    const attachmentRef = input.attachmentRef?.trim() || null;
    const now = new Date();

    const result = await this.db.transaction(async (tx) => {
      const account = await this.requireAccount(tx, input.accountId, input.workspaceId, userId, {
        write: true,
        allowArchived: false,
      });
      const categoryId = input.categoryId ?? null;
      if (categoryId) await this.requireCategory(tx, input.workspaceId, categoryId);

      const ids: string[] = [];
      let plan: InstallmentPlanDTO | null = null;

      if (installmentCount > 1) {
        const planId = `plan_${crypto.randomUUID().slice(0, 8)}`;
        const [planRow] = await tx
          .insert(installmentPlans)
          .values({
            id: planId,
            workspaceId: input.workspaceId,
            accountId: account.id,
            categoryId,
            description,
            totalAmountCents: input.amountCents,
            installmentCount,
            startDate: purchaseDate,
            createdById: userId,
          })
          .returning();
        plan = toInstallmentPlanDTO(planRow);

        const dates = computeInstallmentDates(purchaseDate, installmentCount, account.closingDay);
        const amounts = splitInstallmentsCents(input.amountCents, installmentCount);
        const rows = amounts.map((amount, index) => ({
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
          attachmentRef,
        }));
        const inserted = await tx.insert(ledgerEntries).values(rows).returning({ id: ledgerEntries.id });
        ids.push(...inserted.map((row) => row.id));
      } else {
        const id = `led_${crypto.randomUUID().slice(0, 8)}`;
        await tx.insert(ledgerEntries).values({
          id,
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
          attachmentRef,
        });
        ids.push(id);
      }

      await tx
        .update(accounts)
        .set({
          currentBalanceCents: sql`${accounts.currentBalanceCents} + ${input.amountCents}`,
          updatedAt: now,
        })
        .where(eq(accounts.id, account.id));

      if (categoryId) {
        await this.upsertPayeeRule(tx, input.workspaceId, description, categoryId);
      }
      return { ids, plan };
    });

    return {
      entries: await this.ledgerEntriesByIds(result.ids, input.workspaceId),
      installmentPlan: result.plan,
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
    const now = new Date();
    const transferGroupId = `tgrp_${crypto.randomUUID().slice(0, 8)}`;
    const debitId = `led_${crypto.randomUUID().slice(0, 8)}`;
    const creditId = `led_${crypto.randomUUID().slice(0, 8)}`;

    await this.db.transaction(async (tx) => {
      const source = await this.requireAccount(tx, input.fromAccountId, input.workspaceId, userId, {
        write: true,
        allowArchived: false,
      });
      const destination = await this.requireAccount(tx, input.toAccountId, input.workspaceId, userId, {
        write: true,
        allowArchived: false,
      });

      await tx.insert(ledgerEntries).values([
        {
          id: debitId,
          workspaceId: input.workspaceId,
          accountId: source.id,
          type: 'TRANSFER',
          amountCents: -input.amountCents,
          description,
          createdById: userId,
          createdAt: now,
          occurredAt,
          status,
          transferGroupId,
        },
        {
          id: creditId,
          workspaceId: input.workspaceId,
          accountId: destination.id,
          type: 'TRANSFER',
          amountCents: input.amountCents,
          description,
          createdById: userId,
          createdAt: now,
          occurredAt,
          status,
          transferGroupId,
        },
      ]);

      await tx
        .update(accounts)
        .set({
          currentBalanceCents: sql`${accounts.currentBalanceCents} - ${input.amountCents}`,
          updatedAt: now,
        })
        .where(eq(accounts.id, source.id));
      await tx
        .update(accounts)
        .set({
          currentBalanceCents: sql`${accounts.currentBalanceCents} + ${input.amountCents}`,
          updatedAt: now,
        })
        .where(eq(accounts.id, destination.id));
    });

    return {
      transferGroupId,
      entries: await this.ledgerEntriesByIds([debitId, creditId], input.workspaceId),
    };
  }

  async updateLedgerEntry(
    entryId: string,
    workspaceId: string,
    userId: string,
    input: UpdateLedgerEntryInput
  ): Promise<LedgerEntryDTO> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(ledgerEntries)
        .where(and(eq(ledgerEntries.id, entryId), eq(ledgerEntries.workspaceId, workspaceId)))
        .limit(1)
        .for('update');
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');
      if (existing.status === 'VOID') {
        throw new RepositoryError('VALIDATION', 'Voided ledger entries cannot be edited');
      }

      const oldAccount = await this.requireAccount(tx, existing.accountId, workspaceId, userId, {
        write: true,
        allowArchived: true,
      });
      const newAccountId = input.accountId ?? existing.accountId;
      const newAccount =
        newAccountId === oldAccount.id
          ? oldAccount
          : await this.requireAccount(tx, newAccountId, workspaceId, userId, {
              write: true,
              allowArchived: false,
            });

      const newAmount =
        input.amountCents !== undefined ? assertSafeCents(input.amountCents, 'amountCents') : existing.amountCents;
      if (input.amountCents !== undefined && newAmount === 0) {
        throw new RepositoryError('VALIDATION', 'Transaction amount must be non-zero');
      }
      if (
        existing.installmentPlanId &&
        newAccountId !== existing.accountId
      ) {
        throw new RepositoryError(
          'VALIDATION',
          'A single installment cannot move to another account; void and recreate the plan'
        );
      }
      if (
        existing.transferGroupId &&
        (newAccountId !== existing.accountId ||
          newAmount !== existing.amountCents ||
          (input.occurredAt !== undefined &&
            coerceOccurredAt(input.occurredAt).getTime() !== existing.occurredAt.getTime()))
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
          await this.requireCategory(tx, workspaceId, candidate);
          categoryId = candidate;
        }
      }

      const status: LedgerEditableStatus = input.status ?? existing.status;
      if (status !== 'CLEARED' && status !== 'PENDING') {
        throw new RepositoryError('VALIDATION', 'Status must be CLEARED or PENDING');
      }
      const occurredAt =
        input.occurredAt !== undefined ? coerceOccurredAt(input.occurredAt) : existing.occurredAt;
      const attachmentRef =
        input.attachmentRef !== undefined
          ? input.attachmentRef?.trim() || null
          : existing.attachmentRef;

      if (newAccount.id === oldAccount.id) {
        const delta = newAmount - existing.amountCents;
        if (delta !== 0) {
          await tx
            .update(accounts)
            .set({
              currentBalanceCents: sql`${accounts.currentBalanceCents} + ${delta}`,
              updatedAt: now,
            })
            .where(eq(accounts.id, oldAccount.id));
        }
      } else {
        await tx
          .update(accounts)
          .set({
            currentBalanceCents: sql`${accounts.currentBalanceCents} - ${existing.amountCents}`,
            updatedAt: now,
          })
          .where(eq(accounts.id, oldAccount.id));
        await tx
          .update(accounts)
          .set({
            currentBalanceCents: sql`${accounts.currentBalanceCents} + ${newAmount}`,
            updatedAt: now,
          })
          .where(eq(accounts.id, newAccount.id));
      }

      await tx
        .update(ledgerEntries)
        .set({
          accountId: newAccount.id,
          type:
            existing.type === 'INCOME' || existing.type === 'EXPENSE'
              ? newAmount > 0
                ? 'INCOME'
                : 'EXPENSE'
              : existing.type,
          amountCents: newAmount,
          description,
          categoryId,
          status,
          occurredAt,
          attachmentRef,
        })
        .where(eq(ledgerEntries.id, existing.id));

      if (existing.installmentPlanId && newAmount !== existing.amountCents) {
        const delta = newAmount - existing.amountCents;
        await tx
          .update(installmentPlans)
          .set({ totalAmountCents: sql`${installmentPlans.totalAmountCents} + ${delta}` })
          .where(eq(installmentPlans.id, existing.installmentPlanId));
      }

      if (categoryId && (input.categoryId !== undefined || input.description !== undefined)) {
        await this.upsertPayeeRule(tx, workspaceId, description, categoryId);
      }
    });

    const [updated] = await this.ledgerEntriesByIds([entryId], workspaceId);
    if (!updated) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');
    return updated;
  }

  async voidLedgerEntry(
    entryId: string,
    workspaceId: string,
    userId: string
  ): Promise<LedgerEntryDTO> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(ledgerEntries)
        .where(and(eq(ledgerEntries.id, entryId), eq(ledgerEntries.workspaceId, workspaceId)))
        .limit(1)
        .for('update');
      if (!existing) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');

      const entriesToVoid = existing.transferGroupId
        ? await tx
            .select()
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.workspaceId, workspaceId),
                eq(ledgerEntries.transferGroupId, existing.transferGroupId)
              )
            )
            .for('update')
        : [existing];

      const active = entriesToVoid.filter((entry) => entry.status !== 'VOID');
      for (const entry of active) {
        await this.requireAccount(tx, entry.accountId, workspaceId, userId, {
          write: true,
          allowArchived: true,
        });
        await tx
          .update(accounts)
          .set({
            currentBalanceCents: sql`${accounts.currentBalanceCents} - ${entry.amountCents}`,
            updatedAt: now,
          })
          .where(eq(accounts.id, entry.accountId));
      }
      if (active.length > 0) {
        await tx
          .update(ledgerEntries)
          .set({ status: 'VOID' })
          .where(inArray(ledgerEntries.id, active.map((entry) => entry.id)));
      }
    });

    const [voided] = await this.ledgerEntriesByIds([entryId], workspaceId);
    if (!voided) throw new RepositoryError('NOT_FOUND', 'Ledger entry not found');
    return voided;
  }

  async suggestCategory(
    workspaceId: string,
    userId: string,
    description: string
  ): Promise<CategorySuggestionDTO | null> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return null;
    return this.suggestWithExecutor(this.db, workspaceId, description);
  }

  async learnPayeeRule(
    workspaceId: string,
    description: string,
    categoryId: string
  ): Promise<PayeeRuleDTO | null> {
    return this.upsertPayeeRule(this.db, workspaceId, description, categoryId);
  }

  async previewImport(
    workspaceId: string,
    userId: string,
    accountId: string,
    rows: readonly ParsedStatementRow[]
  ): Promise<ImportPreviewResult> {
    await this.requireAccount(this.db, accountId, workspaceId, userId, { write: false });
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
    const signatures = await this.readImportSignatures(
      this.db,
      accountId,
      [...new Set(normalizedRows.map((item) => item.importHash))],
      [...new Set(normalizedRows.map((item) => item.externalId).filter((id): id is string => Boolean(id)))]
    );
    const context = await this.predictionContext(this.db, workspaceId);

    const previewRows: ImportPreviewRow[] = normalizedRows.map((item) => {
      let duplicateReason: ImportPreviewRow['duplicateReason'] = null;
      if (signatures.hashes.has(item.importHash)) {
        duplicateReason = 'IMPORT_HASH';
      } else if (
        this.isExternalSignatureDuplicate(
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

    let result: { ids: string[]; totalAmountCents: number };
    try {
      result = await this.db.transaction(async (tx) => {
        const account = await this.requireAccount(tx, input.accountId, input.workspaceId, userId, {
          write: true,
          allowArchived: false,
        });
        if (prepared.length === 0) return { ids: [], totalAmountCents: 0 };

        const validCategories = new Set(
          (
            await tx
              .select({ id: categories.id })
              .from(categories)
              .where(eq(categories.workspaceId, input.workspaceId))
          ).map((row) => row.id)
        );
        for (const [index, row] of prepared.entries()) {
          if (row.categoryId && !validCategories.has(row.categoryId)) {
            throw new RepositoryError(
              'VALIDATION',
              `Row ${index + 1}: category not found in active workspace`
            );
          }
        }

        const signatures = await this.readImportSignatures(
          tx,
          input.accountId,
          [...new Set(prepared.map((row) => row.importHash))],
          [...new Set(prepared.map((row) => row.externalId).filter((id): id is string => Boolean(id)))]
        );
        const now = new Date();
        const toInsert: (typeof ledgerEntries.$inferInsert)[] = [];
        const learnedRules: { description: string; categoryId: string }[] = [];

        for (const row of prepared) {
          const isDuplicate =
            signatures.hashes.has(row.importHash) ||
            this.isExternalSignatureDuplicate(
              signatures.external,
              row.externalId,
              row.amountCents,
              row.occurredDateISO
            );
          if (isDuplicate) continue;

          const id = `led_${crypto.randomUUID().slice(0, 8)}`;
          toInsert.push({
            id,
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
            externalId: row.externalId,
            importHash: row.importHash,
          });
          signatures.hashes.add(row.importHash);
          if (row.externalId) {
            const list = signatures.external.get(row.externalId) ?? [];
            list.push({ amountCents: row.amountCents, dateISO: row.occurredDateISO });
            signatures.external.set(row.externalId, list);
          }
          if (row.categoryId) {
            learnedRules.push({ description: row.description, categoryId: row.categoryId });
          }
        }

        if (toInsert.length === 0) return { ids: [], totalAmountCents: 0 };

        const ids = toInsert.map((row) => row.id as string);
        const totalAmountCents = toInsert.reduce(
          (sum, row) => sum + (row.amountCents as number),
          0
        );
        assertSafeCents(totalAmountCents, 'totalAmountCents');
        await tx.insert(ledgerEntries).values(toInsert);
        await tx
          .update(accounts)
          .set({
            currentBalanceCents: sql`${accounts.currentBalanceCents} + ${totalAmountCents}`,
            updatedAt: now,
          })
          .where(eq(accounts.id, account.id));
        for (const learned of learnedRules) {
          await this.upsertPayeeRule(tx, input.workspaceId, learned.description, learned.categoryId);
        }
        return { ids, totalAmountCents };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RepositoryError(
          'CONFLICT',
          'The statement changed while importing; preview it again before committing'
        );
      }
      throw error;
    }

    return {
      importedCount: result.ids.length,
      skippedDuplicateCount: prepared.length - result.ids.length,
      totalAmountCents: result.totalAmountCents,
      entries: await this.ledgerEntriesByIds(result.ids, input.workspaceId),
    };
  }

  // -------------------------------------------------------------------------
  // Part 3 — Monthly budgets
  // -------------------------------------------------------------------------

  private async spentByCategory(
    workspaceId: string,
    monthKey: string
  ): Promise<Map<string, number>> {
    const { start, end } = monthRangeUtc(monthKey);
    const rows = await this.db
      .select({ categoryId: ledgerEntries.categoryId, amountCents: ledgerEntries.amountCents })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.workspaceId, workspaceId),
          eq(ledgerEntries.type, 'EXPENSE'),
          ne(ledgerEntries.status, 'VOID'),
          gte(ledgerEntries.occurredAt, start),
          lt(ledgerEntries.occurredAt, end),
          isNotNull(ledgerEntries.categoryId)
        )
      );
    const spent = new Map<string, number>();
    for (const row of rows) {
      if (!row.categoryId) continue;
      spent.set(row.categoryId, (spent.get(row.categoryId) ?? 0) + Math.abs(row.amountCents));
    }
    return spent;
  }

  async listBudgets(
    workspaceId: string,
    userId: string,
    monthKey: string
  ): Promise<BudgetStatusDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    assertMonthKey(monthKey);
    const [categoryRows, budgetRows, spent] = await Promise.all([
      this.db
        .select()
        .from(categories)
        .where(and(eq(categories.workspaceId, workspaceId), eq(categories.kind, 'EXPENSE')))
        .orderBy(asc(categories.name)),
      this.db
        .select()
        .from(monthlyBudgets)
        .where(
          and(eq(monthlyBudgets.workspaceId, workspaceId), eq(monthlyBudgets.monthKey, monthKey))
        ),
      this.spentByCategory(workspaceId, monthKey),
    ]);
    const budgetByCategory = new Map(budgetRows.map((row) => [row.categoryId, row]));
    return categoryRows.map((category) =>
      toBudgetStatusDTO(
        category,
        budgetByCategory.get(category.id) ?? null,
        spent.get(category.id) ?? 0,
        monthKey
      )
    );
  }

  async upsertBudget(
    workspaceId: string,
    userId: string,
    input: UpsertBudgetInput
  ): Promise<BudgetStatusDTO> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    assertMonthKey(input.monthKey);
    const category = await this.requireCategory(this.db, workspaceId, input.categoryId);
    if (category.kind !== 'EXPENSE') {
      throw new RepositoryError('VALIDATION', 'Budgets can only target EXPENSE categories');
    }
    try {
      assertSafeCents(input.limitCents, 'limitCents');
    } catch (err) {
      throw toValidationError(err);
    }
    if (input.limitCents < 0) {
      throw new RepositoryError('VALIDATION', 'limitCents must be non-negative');
    }

    const now = new Date();
    const [row] = await this.db
      .insert(monthlyBudgets)
      .values({
        id: `bud_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        categoryId: input.categoryId,
        monthKey: input.monthKey,
        limitCents: input.limitCents,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          monthlyBudgets.workspaceId,
          monthlyBudgets.categoryId,
          monthlyBudgets.monthKey,
        ],
        set: { limitCents: input.limitCents, updatedAt: now },
      })
      .returning();
    const spent = await this.spentByCategory(workspaceId, input.monthKey);
    return toBudgetStatusDTO(
      category,
      row,
      spent.get(input.categoryId) ?? 0,
      input.monthKey
    );
  }

  async copyBudgetsFromPreviousMonth(
    workspaceId: string,
    userId: string,
    input: CopyPreviousBudgetsInput
  ): Promise<CopyBudgetsResult> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    assertMonthKey(input.monthKey);
    const sourceMonthKey = addMonths(input.monthKey, -1);
    const copiedCount = await this.db.transaction(async (tx) => {
      const source = await tx
        .select()
        .from(monthlyBudgets)
        .where(
          and(
            eq(monthlyBudgets.workspaceId, workspaceId),
            eq(monthlyBudgets.monthKey, sourceMonthKey)
          )
        );
      if (source.length === 0) return 0;

      const categoryRows = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.workspaceId, workspaceId));
      const validCategories = new Set(categoryRows.map((row) => row.id));
      const target = await tx
        .select()
        .from(monthlyBudgets)
        .where(
          and(
            eq(monthlyBudgets.workspaceId, workspaceId),
            eq(monthlyBudgets.monthKey, input.monthKey)
          )
        );
      const targetByCategory = new Map(target.map((row) => [row.categoryId, row]));
      const now = new Date();
      let count = 0;

      for (const sourceBudget of source) {
        if (!validCategories.has(sourceBudget.categoryId)) continue;
        const existing = targetByCategory.get(sourceBudget.categoryId);
        if (existing) {
          if (input.overwrite) {
            await tx
              .update(monthlyBudgets)
              .set({ limitCents: sourceBudget.limitCents, updatedAt: now })
              .where(eq(monthlyBudgets.id, existing.id));
            count += 1;
          }
          continue;
        }
        const inserted = await tx
          .insert(monthlyBudgets)
          .values({
            id: `bud_${crypto.randomUUID().slice(0, 8)}`,
            workspaceId,
            categoryId: sourceBudget.categoryId,
            monthKey: input.monthKey,
            limitCents: sourceBudget.limitCents,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: monthlyBudgets.id });
        if (inserted.length > 0) count += 1;
      }
      return count;
    });

    return { monthKey: input.monthKey, sourceMonthKey, copiedCount };
  }

  // -------------------------------------------------------------------------
  // Part 3 — Recurring rules
  // -------------------------------------------------------------------------

  private async hydrateRecurringRule(
    executor: DbExecutor,
    row: RecurringRuleRow
  ): Promise<RecurringRuleDTO> {
    const [joined] = await executor
      .select({ accountName: accounts.name, categoryName: categories.name })
      .from(recurringRules)
      .innerJoin(accounts, eq(recurringRules.accountId, accounts.id))
      .leftJoin(categories, eq(recurringRules.categoryId, categories.id))
      .where(eq(recurringRules.id, row.id))
      .limit(1);
    return toRecurringRuleDTO(row, joined?.accountName ?? 'Conta', joined?.categoryName ?? null);
  }

  private validateRecurringFields(input: {
    name?: string;
    kind?: string;
    amountCents?: number;
    dueDay?: number;
    isActive?: boolean;
  }): void {
    if (input.name !== undefined && !input.name.trim()) {
      throw new RepositoryError('VALIDATION', 'Recurring rule name is required');
    }
    if (input.kind !== undefined && input.kind !== 'EXPENSE' && input.kind !== 'INCOME') {
      throw new RepositoryError('VALIDATION', 'kind must be EXPENSE or INCOME');
    }
    if (input.amountCents !== undefined) {
      try {
        assertSafeCents(input.amountCents, 'amountCents');
      } catch (err) {
        throw toValidationError(err);
      }
      if (input.amountCents <= 0) {
        throw new RepositoryError('VALIDATION', 'amountCents must be positive');
      }
    }
    if (
      input.dueDay !== undefined &&
      (!Number.isInteger(input.dueDay) || input.dueDay < 1 || input.dueDay > 31)
    ) {
      throw new RepositoryError('VALIDATION', 'dueDay must be an integer between 1 and 31');
    }
    if (input.isActive !== undefined && typeof input.isActive !== 'boolean') {
      throw new RepositoryError('VALIDATION', 'isActive must be a boolean');
    }
  }

  async listRecurringRules(
    workspaceId: string,
    userId: string,
    monthKey?: string
  ): Promise<RecurringRuleWithStatusDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    const month = monthKey ?? currentMonthKeyUtc();
    assertMonthKey(month);
    const rows = await this.db
      .select({
        rule: recurringRules,
        accountName: accounts.name,
        categoryName: categories.name,
      })
      .from(recurringRules)
      .innerJoin(accounts, eq(recurringRules.accountId, accounts.id))
      .leftJoin(categories, eq(recurringRules.categoryId, categories.id))
      .where(eq(recurringRules.workspaceId, workspaceId))
      .orderBy(asc(recurringRules.dueDay), asc(recurringRules.name), asc(recurringRules.id));
    const paidRows = await this.db
      .select({ id: ledgerEntries.id, recurringRuleId: ledgerEntries.recurringRuleId })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.workspaceId, workspaceId),
          eq(ledgerEntries.recurringMonth, month),
          ne(ledgerEntries.status, 'VOID'),
          isNotNull(ledgerEntries.recurringRuleId)
        )
      );
    const paidByRule = new Map<string, string>();
    for (const row of paidRows) {
      if (row.recurringRuleId) paidByRule.set(row.recurringRuleId, row.id);
    }
    return rows.map((row) =>
      toRecurringRuleWithStatusDTO(
        row.rule,
        row.accountName,
        row.categoryName,
        month,
        paidByRule.get(row.rule.id) ?? null
      )
    );
  }

  async createRecurringRule(
    workspaceId: string,
    userId: string,
    input: CreateRecurringRuleInput
  ): Promise<RecurringRuleDTO> {
    this.validateRecurringFields(input);
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const account = await this.requireAccount(tx, input.accountId, workspaceId, userId, {
        write: true,
      });
      const categoryId = input.categoryId ?? null;
      if (categoryId) await this.requireCategory(tx, workspaceId, categoryId);
      const [created] = await tx
        .insert(recurringRules)
        .values({
          id: `rec_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId,
          accountId: account.id,
          categoryId,
          name: input.name.trim(),
          kind: input.kind ?? 'EXPENSE',
          amountCents: input.amountCents,
          dueDay: input.dueDay,
          isActive: input.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return created;
    });
    return this.hydrateRecurringRule(this.db, row);
  }

  async updateRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    input: UpdateRecurringRuleInput
  ): Promise<RecurringRuleDTO | null> {
    this.validateRecurringFields(input);
    const row = await this.db.transaction(async (tx) => {
      await this.requireWorkspaceAccess(tx, workspaceId, userId);
      const [existing] = await tx
        .select()
        .from(recurringRules)
        .where(and(eq(recurringRules.id, ruleId), eq(recurringRules.workspaceId, workspaceId)))
        .limit(1)
        .for('update');
      if (!existing) return null;

      const patch: Partial<typeof recurringRules.$inferInsert> = {};
      if (input.accountId !== undefined) {
        const account = await this.requireAccount(tx, input.accountId, workspaceId, userId, {
          write: true,
        });
        patch.accountId = account.id;
      }
      if (input.categoryId !== undefined) {
        if (input.categoryId === null) {
          patch.categoryId = null;
        } else {
          await this.requireCategory(tx, workspaceId, input.categoryId);
          patch.categoryId = input.categoryId;
        }
      }
      if (input.name !== undefined) patch.name = input.name.trim();
      if (input.kind !== undefined) patch.kind = input.kind;
      if (input.amountCents !== undefined) patch.amountCents = input.amountCents;
      if (input.dueDay !== undefined) patch.dueDay = input.dueDay;
      if (input.isActive !== undefined) patch.isActive = input.isActive;

      const [updated] = await tx
        .update(recurringRules)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(recurringRules.id, existing.id))
        .returning();
      return updated;
    });
    if (!row) return null;
    return this.hydrateRecurringRule(this.db, row);
  }

  async deleteRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string
  ): Promise<boolean> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    const deleted = await this.db
      .delete(recurringRules)
      .where(and(eq(recurringRules.id, ruleId), eq(recurringRules.workspaceId, workspaceId)))
      .returning({ id: recurringRules.id });
    return deleted.length > 0;
  }

  async payRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    monthKey: string
  ): Promise<PayRecurringRuleResult> {
    assertMonthKey(monthKey, 'monthKey');
    const { year, monthIndex } = monthRangeUtc(monthKey);

    let entryId: string;
    try {
      entryId = await this.db.transaction(async (tx) => {
        await this.requireWorkspaceAccess(tx, workspaceId, userId);
        const [rule] = await tx
          .select()
          .from(recurringRules)
          .where(and(eq(recurringRules.id, ruleId), eq(recurringRules.workspaceId, workspaceId)))
          .limit(1)
          .for('update');
        if (!rule) throw new RepositoryError('NOT_FOUND', 'Recurring rule not found');
        if (!rule.isActive) {
          throw new RepositoryError('VALIDATION', 'Recurring rule is not active');
        }
        const account = await this.requireAccount(tx, rule.accountId, workspaceId, userId, {
          write: true,
        });
        if (rule.categoryId) await this.requireCategory(tx, workspaceId, rule.categoryId);

        const [alreadyPaid] = await tx
          .select({ id: ledgerEntries.id })
          .from(ledgerEntries)
          .where(
            and(
              eq(ledgerEntries.recurringRuleId, rule.id),
              eq(ledgerEntries.recurringMonth, monthKey),
              ne(ledgerEntries.status, 'VOID')
            )
          )
          .limit(1);
        if (alreadyPaid) {
          throw new RepositoryError(
            'CONFLICT',
            `Recurring rule "${rule.name}" is already paid for ${monthKey}`
          );
        }

        const day = clampCycleDay(rule.dueDay, year, monthIndex);
        const occurredAt = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0));
        const signedAmountCents = rule.kind === 'INCOME' ? rule.amountCents : -rule.amountCents;
        const now = new Date();
        const id = `led_${crypto.randomUUID().slice(0, 8)}`;
        await tx.insert(ledgerEntries).values({
          id,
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
          recurringRuleId: rule.id,
          recurringMonth: monthKey,
        });
        await tx
          .update(accounts)
          .set({
            currentBalanceCents: sql`${accounts.currentBalanceCents} + ${signedAmountCents}`,
            updatedAt: now,
          })
          .where(eq(accounts.id, account.id));
        if (rule.categoryId) {
          await this.upsertPayeeRule(tx, workspaceId, rule.name, rule.categoryId);
        }
        return id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RepositoryError(
          'CONFLICT',
          `Recurring rule "${ruleId}" is already paid for ${monthKey}`
        );
      }
      throw error;
    }

    const [entry] = await this.ledgerEntriesByIds([entryId], workspaceId);
    if (!entry) throw new RepositoryError('NOT_FOUND', 'Posted recurring entry not found');
    const rule = (await this.listRecurringRules(workspaceId, userId, monthKey)).find(
      (candidate) => candidate.id === ruleId
    );
    if (!rule) throw new RepositoryError('NOT_FOUND', 'Recurring rule not found');
    return { entry, rule };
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
    const ruleRows = await this.db
      .select({ kind: recurringRules.kind, amountCents: recurringRules.amountCents })
      .from(recurringRules)
      .where(
        and(eq(recurringRules.workspaceId, workspaceId), eq(recurringRules.isActive, true))
      );
    let recurringEarningsCents = 0;
    let recurringSpendingCents = 0;
    for (const row of ruleRows) {
      if (row.kind === 'INCOME') recurringEarningsCents += row.amountCents;
      else recurringSpendingCents += row.amountCents;
    }

    const installmentRows = await this.db
      .select({ occurredAt: ledgerEntries.occurredAt, amountCents: ledgerEntries.amountCents })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.workspaceId, workspaceId),
          eq(ledgerEntries.type, 'EXPENSE'),
          ne(ledgerEntries.status, 'VOID'),
          isNotNull(ledgerEntries.installmentPlanId)
        )
      );
    const installmentsByMonth = new Map<string, number>();
    for (const row of installmentRows) {
      const key = row.occurredAt.toISOString().slice(0, 7);
      installmentsByMonth.set(
        key,
        (installmentsByMonth.get(key) ?? 0) + Math.abs(row.amountCents)
      );
    }
    const scheduledInstallmentsByMonth: Record<string, number> = {};
    for (const key of [...installmentsByMonth.keys()].sort()) {
      scheduledInstallmentsByMonth[key] = installmentsByMonth.get(key)!;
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
      throw toValidationError(err);
    }
  }

  async listProjectionScenarios(
    workspaceId: string,
    userId: string
  ): Promise<ProjectionScenarioDTO[]> {
    if (!(await this.hasWorkspaceAccess(workspaceId, userId))) return [];
    const rows = await this.db
      .select()
      .from(projectionScenarios)
      .where(eq(projectionScenarios.workspaceId, workspaceId))
      .orderBy(
        asc(projectionScenarios.createdAt),
        asc(projectionScenarios.name),
        asc(projectionScenarios.id)
      );
    return rows.map((row) => toProjectionScenarioDTO(row));
  }

  async createProjectionScenario(
    workspaceId: string,
    userId: string,
    input: SaveProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    this.validateScenarioPatch(input);
    const name = (input.name ?? '').trim();
    if (!name) throw new RepositoryError('VALIDATION', 'Scenario name is required');

    const [existing] = await this.db
      .select()
      .from(projectionScenarios)
      .where(
        and(eq(projectionScenarios.workspaceId, workspaceId), eq(projectionScenarios.name, name))
      )
      .limit(1);
    if (existing) {
      const updated = await this.updateProjectionScenario(existing.id, workspaceId, userId, input);
      if (!updated) throw new RepositoryError('NOT_FOUND', 'Scenario not found');
      return updated;
    }

    const now = new Date();
    try {
      const [row] = await this.db
        .insert(projectionScenarios)
        .values({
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
          monthOverridesJson: JSON.stringify(cloneOverrides(input.overrides)),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return toProjectionScenarioDTO(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const [raced] = await this.db
          .select()
          .from(projectionScenarios)
          .where(
            and(
              eq(projectionScenarios.workspaceId, workspaceId),
              eq(projectionScenarios.name, name)
            )
          )
          .limit(1);
        if (raced) {
          const updated = await this.updateProjectionScenario(
            raced.id,
            workspaceId,
            userId,
            input
          );
          if (updated) return updated;
        }
        throw new RepositoryError('CONFLICT', `A scenario named "${name}" already exists`);
      }
      throw error;
    }
  }

  async updateProjectionScenario(
    scenarioId: string,
    workspaceId: string,
    userId: string,
    input: UpdateProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO | null> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    this.validateScenarioPatch(input);
    const patch: Partial<typeof projectionScenarios.$inferInsert> = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.syncAccounts !== undefined) patch.syncAccounts = input.syncAccounts;
    if (input.startingCashCents !== undefined) patch.startingCashCents = input.startingCashCents;
    if (input.monthlyEarningsCents !== undefined) {
      patch.monthlyEarningsCents = input.monthlyEarningsCents;
    }
    if (input.monthlySpendingCents !== undefined) {
      patch.monthlySpendingCents = input.monthlySpendingCents;
    }
    if (input.earningsDeltaCents !== undefined) patch.earningsDeltaCents = input.earningsDeltaCents;
    if (input.spendingDeltaCents !== undefined) patch.spendingDeltaCents = input.spendingDeltaCents;
    if (input.oneTimeShockCents !== undefined) patch.oneTimeShockCents = input.oneTimeShockCents;
    if (input.shockMonth !== undefined) patch.shockMonth = input.shockMonth;
    if (input.overrides !== undefined) {
      patch.monthOverridesJson = JSON.stringify(cloneOverrides(input.overrides));
    }

    try {
      const [updated] = await this.db
        .update(projectionScenarios)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(projectionScenarios.id, scenarioId),
            eq(projectionScenarios.workspaceId, workspaceId)
          )
        )
        .returning();
      if (!updated) return null;
      return toProjectionScenarioDTO(updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new RepositoryError(
          'CONFLICT',
          `A scenario named "${input.name?.trim() ?? ''}" already exists`
        );
      }
      throw error;
    }
  }

  async deleteProjectionScenario(
    scenarioId: string,
    workspaceId: string,
    userId: string
  ): Promise<boolean> {
    await this.requireWorkspaceAccess(this.db, workspaceId, userId);
    const deleted = await this.db
      .delete(projectionScenarios)
      .where(
        and(
          eq(projectionScenarios.id, scenarioId),
          eq(projectionScenarios.workspaceId, workspaceId)
        )
      )
      .returning({ id: projectionScenarios.id });
    return deleted.length > 0;
  }
}
