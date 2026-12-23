import type { CategorySuggestion } from '../domain/categorizer.js';
import type { ParsedStatementRow } from '../domain/importer/types.js';
import type { MonthlyOverride } from '../domain/projection.js';
import type {
  AccountType,
  CategoryKind,
  LedgerEntryStatus,
  LedgerEntryType,
  RecurringRuleKind,
  WorkspaceRole,
} from '../db/schema.js';

export type RepositoryErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT';

export class RepositoryError extends Error {
  constructor(
    readonly code: RepositoryErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'RepositoryError';
  }

  get statusCode(): number {
    if (this.code === 'FORBIDDEN') return 403;
    if (this.code === 'NOT_FOUND') return 404;
    if (this.code === 'CONFLICT') return 409;
    return 400;
  }
}

export interface UserDTO {
  id: string;
  email: string;
  name: string;
}

export interface WorkspaceDTO {
  id: string;
  name: string;
  currency: string;
  isShared: boolean;
  role: WorkspaceRole;
  createdAt: string;
}

export interface AccountDelegationDTO {
  targetWorkspaceId: string;
  targetWorkspaceName: string;
  canWrite: boolean;
}

export interface AccountDTO {
  id: string;
  workspaceId: string;
  ownerId: string;
  ownerName: string;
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
  isDelegated: boolean;
  delegations: AccountDelegationDTO[];
  createdAt: string;
}

export interface EnvelopeDTO {
  id: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  name: string;
  targetAmountCents: number | null;
  balanceCents: number;
  createdAt: string;
}

export interface LedgerEntryDTO {
  id: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  type: LedgerEntryType;
  amountCents: number;
  description: string;
  createdById: string;
  createdAt: string;
  occurredAt: string;
  categoryId: string | null;
  categoryName: string | null;
  status: LedgerEntryStatus;
  installmentPlanId: string | null;
  installmentIndex: number | null;
  installmentTotal: number | null;
  transferGroupId: string | null;
  externalId: string | null;
  importHash: string | null;
  attachmentRef: string | null;
  recurringRuleId: string | null;
  recurringMonth: string | null;
}

export interface CategoryDTO {
  id: string;
  workspaceId: string;
  name: string;
  kind: CategoryKind;
  color: string | null;
  createdAt: string;
}

export interface CreateCategoryInput {
  name: string;
  kind?: CategoryKind;
  color?: string | null;
}

export interface PayeeRuleDTO {
  id: string;
  workspaceId: string;
  normalizedPattern: string;
  displayPayee: string;
  categoryId: string;
  hitCount: number;
  updatedAt: string;
}

export interface InstallmentPlanDTO {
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

export type LedgerEditableStatus = Exclude<LedgerEntryStatus, 'VOID'>;

export interface LedgerTotals {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

export interface LedgerQueryFilters {
  month?: string;
  accountId?: string;
  categoryId?: string;
  search?: string;
  status?: LedgerEntryStatus;
  groupInstallments?: boolean;
}

export interface InstallmentGroupDTO {
  planId: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  categoryId: string | null;
  categoryName: string | null;
  description: string;
  totalAmountCents: number;
  installmentCount: number;
  startDate: string;
  entries: LedgerEntryDTO[];
}

export interface LedgerQueryResult {
  entries: LedgerEntryDTO[];
  totals: LedgerTotals;
  installmentGroups: InstallmentGroupDTO[];
}

export interface CreateLedgerEntryInput {
  workspaceId: string;
  accountId: string;
  type?: 'INCOME' | 'EXPENSE';
  /** Signed cents. For installments this is the signed plan total. */
  amountCents: number;
  description: string;
  categoryId?: string | null;
  occurredAt?: string | Date;
  status?: LedgerEditableStatus;
  attachmentRef?: string | null;
  installmentCount?: number;
}

export interface CreateLedgerEntryResult {
  entries: LedgerEntryDTO[];
  installmentPlan: InstallmentPlanDTO | null;
}

export interface UpdateLedgerEntryInput {
  accountId?: string;
  description?: string;
  categoryId?: string | null;
  amountCents?: number;
  status?: LedgerEditableStatus;
  occurredAt?: string | Date;
  attachmentRef?: string | null;
}

export interface CreateTransferInput {
  workspaceId: string;
  fromAccountId: string;
  toAccountId: string;
  /** Positive cents moved from the source account to the destination. */
  amountCents: number;
  occurredAt?: string | Date;
  description?: string;
  status?: LedgerEditableStatus;
}

export interface CreateTransferResult {
  transferGroupId: string;
  entries: LedgerEntryDTO[];
}

export type CategorySuggestionDTO = CategorySuggestion;

export interface ImportPreviewRow extends ParsedStatementRow {
  normalizedDescription: string;
  importHash: string;
  isDuplicate: boolean;
  duplicateReason: 'IMPORT_HASH' | 'EXTERNAL_ID' | null;
  categoryId: string | null;
  categoryName: string | null;
  suggestion: CategorySuggestionDTO | null;
  selected: boolean;
}

export interface ImportPreviewResult {
  accountId: string;
  rows: ImportPreviewRow[];
  summary: {
    totalRows: number;
    duplicateRows: number;
    newRows: number;
  };
}

export interface CommitImportRow extends ParsedStatementRow {
  categoryId?: string | null;
}

export interface CommitImportInput {
  workspaceId: string;
  accountId: string;
  rows: CommitImportRow[];
}

export interface CommitImportResult {
  importedCount: number;
  skippedDuplicateCount: number;
  totalAmountCents: number;
  entries: LedgerEntryDTO[];
}

export interface CreateWorkspaceInput {
  name: string;
  currency?: string;
  isShared?: boolean;
}

export interface CreateAccountInput {
  workspaceId: string;
  ownerId: string;
  name: string;
  institution: string;
  type: AccountType;
  currency?: string;
  initialBalanceCents: number;
  creditLimitCents?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
}

export interface UpdateAccountInput {
  name?: string;
  institution?: string;
  creditLimitCents?: number | null;
  closingDay?: number | null;
  dueDay?: number | null;
  isArchived?: boolean;
}

export interface DelegateAccountInput {
  targetWorkspaceId: string;
  canWrite: boolean;
  remove?: boolean;
}

export interface ReconcileCheckInput {
  actualCents: number;
  createAdjustment?: boolean;
  note?: string;
}

export interface CreateEnvelopeInput {
  workspaceId: string;
  accountId: string;
  name: string;
  targetAmountCents?: number | null;
  balanceCents?: number;
}

export interface UpdateEnvelopeInput {
  name?: string;
  targetAmountCents?: number | null;
  balanceCents?: number;
}

// ---------------------------------------------------------------------------
// Part 3 — Monthly budgets
// ---------------------------------------------------------------------------

export interface BudgetStatusDTO {
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  monthKey: string;
  budgetId: string | null;
  limitCents: number | null;
  /** Positive magnitude of non-void EXPENSE entries for the category in the month. */
  spentCents: number;
  /** `limitCents - spentCents` when a budget exists; positive = leftover, negative = over. */
  remainingCents: number | null;
}

export interface UpsertBudgetInput {
  categoryId: string;
  monthKey: string;
  limitCents: number;
}

export interface CopyPreviousBudgetsInput {
  monthKey: string;
  /** When true, overwrites existing budgets in the target month. Defaults to false (only fills missing ones). */
  overwrite?: boolean;
}

export interface CopyBudgetsResult {
  monthKey: string;
  sourceMonthKey: string;
  copiedCount: number;
}

// ---------------------------------------------------------------------------
// Part 3 — Recurring rules
// ---------------------------------------------------------------------------

export interface RecurringRuleDTO {
  id: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  kind: RecurringRuleKind;
  /** Positive magnitude; the sign is derived from `kind` when posting. */
  amountCents: number;
  dueDay: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringRuleWithStatusDTO extends RecurringRuleDTO {
  monthKey: string;
  /** Due date clamped to the last day of the month (`YYYY-MM-DD`). */
  dueDate: string;
  paid: boolean;
  paidEntryId: string | null;
}

export interface CreateRecurringRuleInput {
  accountId: string;
  categoryId?: string | null;
  name: string;
  kind?: RecurringRuleKind;
  amountCents: number;
  dueDay: number;
  isActive?: boolean;
}

export interface UpdateRecurringRuleInput {
  accountId?: string;
  categoryId?: string | null;
  name?: string;
  kind?: RecurringRuleKind;
  amountCents?: number;
  dueDay?: number;
  isActive?: boolean;
}

export interface PayRecurringRuleResult {
  entry: LedgerEntryDTO;
  rule: RecurringRuleWithStatusDTO;
}

// ---------------------------------------------------------------------------
// Part 3 — Projection context & saved scenarios
// ---------------------------------------------------------------------------

export interface ProjectionContextDTO {
  startingCashCents: number;
  recurringEarningsCents: number;
  recurringSpendingCents: number;
  scheduledInstallmentsByMonth: Record<string, number>;
}

export type MonthOverrides = Record<string, MonthlyOverride>;

export interface ProjectionScenarioDTO {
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

export interface SaveProjectionScenarioInput {
  name: string;
  syncAccounts?: boolean;
  startingCashCents?: number;
  monthlyEarningsCents?: number;
  monthlySpendingCents?: number;
  earningsDeltaCents?: number;
  spendingDeltaCents?: number;
  oneTimeShockCents?: number;
  shockMonth?: string | null;
  overrides?: MonthOverrides;
}

export type UpdateProjectionScenarioInput = Partial<SaveProjectionScenarioInput>;

export interface IfcoinRepository {
  getDefaultUser(): Promise<UserDTO>;

  listWorkspaces(userId: string): Promise<WorkspaceDTO[]>;
  getWorkspace(workspaceId: string, userId: string): Promise<WorkspaceDTO | null>;
  createWorkspace(userId: string, input: CreateWorkspaceInput): Promise<WorkspaceDTO>;
  hasWorkspaceAccess(workspaceId: string, userId: string): Promise<boolean>;

  listAccounts(workspaceId: string, userId: string): Promise<AccountDTO[]>;
  getAccount(accountId: string, workspaceId: string, userId: string): Promise<AccountDTO | null>;
  createAccount(input: CreateAccountInput): Promise<AccountDTO>;
  updateAccount(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: UpdateAccountInput
  ): Promise<AccountDTO | null>;
  delegateAccount(
    accountId: string,
    ownerId: string,
    input: DelegateAccountInput
  ): Promise<AccountDTO | null>;
  reconcileCheck(
    accountId: string,
    workspaceId: string,
    userId: string,
    input: ReconcileCheckInput
  ): Promise<{
    account: AccountDTO;
    expectedCents: number;
    actualCents: number;
    diffCents: number;
    adjustmentEntryId: string | null;
  } | null>;
  archiveAccount(accountId: string, workspaceId: string, userId: string): Promise<boolean>;

  listEnvelopes(workspaceId: string, userId: string): Promise<EnvelopeDTO[]>;
  createEnvelope(userId: string, input: CreateEnvelopeInput): Promise<EnvelopeDTO>;
  updateEnvelope(
    envelopeId: string,
    workspaceId: string,
    userId: string,
    input: UpdateEnvelopeInput
  ): Promise<EnvelopeDTO | null>;

  listLedgerEntries(workspaceId: string, userId: string, limit?: number): Promise<LedgerEntryDTO[]>;

  listCategories(workspaceId: string, userId: string): Promise<CategoryDTO[]>;
  createCategory(
    workspaceId: string,
    userId: string,
    input: CreateCategoryInput
  ): Promise<CategoryDTO>;

  queryLedger(
    workspaceId: string,
    userId: string,
    filters?: LedgerQueryFilters
  ): Promise<LedgerQueryResult>;
  createLedgerEntry(
    userId: string,
    input: CreateLedgerEntryInput
  ): Promise<CreateLedgerEntryResult>;
  createTransfer(userId: string, input: CreateTransferInput): Promise<CreateTransferResult>;
  updateLedgerEntry(
    entryId: string,
    workspaceId: string,
    userId: string,
    input: UpdateLedgerEntryInput
  ): Promise<LedgerEntryDTO>;
  voidLedgerEntry(entryId: string, workspaceId: string, userId: string): Promise<LedgerEntryDTO>;

  suggestCategory(
    workspaceId: string,
    userId: string,
    description: string
  ): Promise<CategorySuggestionDTO | null>;
  learnPayeeRule(
    workspaceId: string,
    description: string,
    categoryId: string
  ): Promise<PayeeRuleDTO | null>;

  previewImport(
    workspaceId: string,
    userId: string,
    accountId: string,
    rows: readonly ParsedStatementRow[]
  ): Promise<ImportPreviewResult>;
  commitImport(userId: string, input: CommitImportInput): Promise<CommitImportResult>;

  listBudgets(workspaceId: string, userId: string, monthKey: string): Promise<BudgetStatusDTO[]>;
  upsertBudget(
    workspaceId: string,
    userId: string,
    input: UpsertBudgetInput
  ): Promise<BudgetStatusDTO>;
  copyBudgetsFromPreviousMonth(
    workspaceId: string,
    userId: string,
    input: CopyPreviousBudgetsInput
  ): Promise<CopyBudgetsResult>;

  listRecurringRules(
    workspaceId: string,
    userId: string,
    monthKey?: string
  ): Promise<RecurringRuleWithStatusDTO[]>;
  createRecurringRule(
    workspaceId: string,
    userId: string,
    input: CreateRecurringRuleInput
  ): Promise<RecurringRuleDTO>;
  updateRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    input: UpdateRecurringRuleInput
  ): Promise<RecurringRuleDTO | null>;
  deleteRecurringRule(ruleId: string, workspaceId: string, userId: string): Promise<boolean>;
  payRecurringRule(
    ruleId: string,
    workspaceId: string,
    userId: string,
    monthKey: string
  ): Promise<PayRecurringRuleResult>;

  getProjectionContext(workspaceId: string, userId: string): Promise<ProjectionContextDTO>;

  listProjectionScenarios(workspaceId: string, userId: string): Promise<ProjectionScenarioDTO[]>;
  createProjectionScenario(
    workspaceId: string,
    userId: string,
    input: SaveProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO>;
  updateProjectionScenario(
    scenarioId: string,
    workspaceId: string,
    userId: string,
    input: UpdateProjectionScenarioInput
  ): Promise<ProjectionScenarioDTO | null>;
  deleteProjectionScenario(scenarioId: string, workspaceId: string, userId: string): Promise<boolean>;
}
