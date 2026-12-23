import type { MonthlyOverride } from './projection';

export type AccountType = 'CHECKING' | 'CREDIT_CARD' | 'SAVINGS' | 'INVESTMENT' | 'CASH';
export type CategoryKind = 'EXPENSE' | 'INCOME' | 'TRANSFER';
export type LedgerEntryStatus = 'CLEARED' | 'PENDING' | 'VOID';
export type LedgerEditableStatus = Exclude<LedgerEntryStatus, 'VOID'>;
export type LedgerEntryType =
  | 'OPENING_BALANCE'
  | 'RECONCILIATION_ADJUSTMENT'
  | 'INCOME'
  | 'EXPENSE'
  | 'TRANSFER';

export interface Workspace {
  id: string;
  name: string;
  currency: string;
  isShared: boolean;
  role: 'OWNER' | 'MEMBER' | 'VIEWER';
  createdAt: string;
}

export interface WorkspaceSummary {
  netWorthCents: number;
  liquidCashCents: number;
  creditDebtCents: number;
  investmentsCents: number;
}

export interface AccountDelegation {
  targetWorkspaceId: string;
  targetWorkspaceName: string;
  canWrite: boolean;
}

export interface Account {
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
  delegations: AccountDelegation[];
  createdAt: string;
}

export interface Envelope {
  id: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  name: string;
  targetAmountCents: number | null;
  balanceCents: number;
  createdAt: string;
}

export interface LedgerEntry {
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

export interface Category {
  id: string;
  workspaceId: string;
  name: string;
  kind: CategoryKind;
  color: string | null;
  createdAt: string;
}

export interface InstallmentPlan {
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

export interface LedgerTotals {
  incomeCents: number;
  /** Signed total of outflows (zero or negative). */
  expenseCents: number;
  netCents: number;
}

export interface LedgerQueryFilters {
  month?: string;
  accountId?: string;
  categoryId?: string;
  search?: string;
  groupInstallments?: boolean;
}

export interface InstallmentGroup {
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
  entries: LedgerEntry[];
}

export interface LedgerResult {
  entries: LedgerEntry[];
  totals: LedgerTotals;
  installmentGroups: InstallmentGroup[];
}

export interface CreateLedgerPayload {
  accountId: string;
  type?: 'INCOME' | 'EXPENSE';
  amountCents: number;
  description: string;
  categoryId?: string | null;
  occurredAt?: string;
  status?: LedgerEditableStatus;
  attachmentRef?: string | null;
  installmentCount?: number;
}

export interface CreateLedgerResult {
  entries: LedgerEntry[];
  installmentPlan: InstallmentPlan | null;
}

export interface TransferPayload {
  fromAccountId: string;
  toAccountId: string;
  amountCents: number;
  occurredAt?: string;
  description?: string;
  status?: LedgerEditableStatus;
}

export interface TransferResult {
  transferGroupId: string;
  entries: LedgerEntry[];
}

export interface UpdateLedgerPayload {
  accountId?: string;
  description?: string;
  categoryId?: string | null;
  amountCents?: number;
  status?: LedgerEditableStatus;
  occurredAt?: string;
  attachmentRef?: string | null;
}

export interface CategorySuggestion {
  categoryId: string;
  categoryName: string;
  confidence: number;
  source: 'RULE' | 'ML_NAIVE_BAYES';
}

export interface ParsedCliPreview {
  kind: 'SINGLE' | 'INSTALLMENT' | 'TRANSFER';
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  description: string;
  amountCents: number | null;
  installmentCount: number;
  perInstallmentCents: number | null;
  totalCents: number | null;
  installmentAmountsCents: number[] | null;
  accountId: string | null;
  accountName: string | null;
  accountAlias: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryAlias: string | null;
  fromAccountId: string | null;
  fromAccountName: string | null;
  fromAccountAlias: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  toAccountAlias: string | null;
}

export interface ImportPreviewRow {
  occurredDateISO: string;
  description: string;
  amountCents: number;
  externalId: string | null;
  normalizedDescription: string;
  importHash: string;
  isDuplicate: boolean;
  duplicateReason: 'IMPORT_HASH' | 'EXTERNAL_ID' | null;
  categoryId: string | null;
  categoryName: string | null;
  suggestion: CategorySuggestion | null;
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
  adapterId?: string;
  filename?: string;
}

export interface ImportCommitRow {
  occurredDateISO: string;
  description: string;
  amountCents: number;
  externalId?: string | null;
  categoryId?: string | null;
}

export interface ImportCommitResult {
  importedCount: number;
  skippedDuplicateCount: number;
  totalAmountCents: number;
  entries: LedgerEntry[];
}

// ---------------------------------------------------------------------------
// Part 3 — Monthly budgets, recurring rules, projection & scenarios
// ---------------------------------------------------------------------------

export type RecurringRuleKind = 'EXPENSE' | 'INCOME';

export interface BudgetStatus {
  categoryId: string;
  categoryName: string;
  categoryColor: string | null;
  monthKey: string;
  budgetId: string | null;
  limitCents: number | null;
  spentCents: number;
  remainingCents: number | null;
}

export interface CopyBudgetsResult {
  monthKey: string;
  sourceMonthKey: string;
  copiedCount: number;
}

export interface RecurringRule {
  id: string;
  workspaceId: string;
  accountId: string;
  accountName: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  kind: RecurringRuleKind;
  amountCents: number;
  dueDay: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringRuleWithStatus extends RecurringRule {
  monthKey: string;
  dueDate: string;
  paid: boolean;
  paidEntryId: string | null;
}

export interface CreateRecurringRulePayload {
  accountId: string;
  categoryId?: string | null;
  name: string;
  kind?: RecurringRuleKind;
  amountCents: number;
  dueDay: number;
  isActive?: boolean;
}

export type UpdateRecurringRulePayload = Partial<CreateRecurringRulePayload>;

export interface PayRecurringRuleResult {
  entry: LedgerEntry;
  rule: RecurringRuleWithStatus;
}

export interface ProjectionContext {
  startingCashCents: number;
  recurringEarningsCents: number;
  recurringSpendingCents: number;
  scheduledInstallmentsByMonth: Record<string, number>;
}

export interface ProjectionScenario {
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
  overrides: Record<string, MonthlyOverride>;
  createdAt: string;
  updatedAt: string;
}

export interface SaveProjectionScenarioPayload {
  name: string;
  syncAccounts?: boolean;
  startingCashCents?: number;
  monthlyEarningsCents?: number;
  monthlySpendingCents?: number;
  earningsDeltaCents?: number;
  spendingDeltaCents?: number;
  oneTimeShockCents?: number;
  shockMonth?: string | null;
  overrides?: Record<string, MonthlyOverride>;
}

export type UpdateProjectionScenarioPayload = Partial<SaveProjectionScenarioPayload>;

async function request<T>(url: string, options: RequestInit = {}, workspaceId?: string): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(options.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
    ...(workspaceId ? { 'X-Workspace-Id': workspaceId } : {}),
    ...((options.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

function ledgerQueryString(filters: LedgerQueryFilters): string {
  const params = new URLSearchParams();
  if (filters.month) params.set('month', filters.month);
  if (filters.accountId) params.set('accountId', filters.accountId);
  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.groupInstallments) params.set('groupInstallments', 'true');
  const query = params.toString();
  return query ? `?${query}` : '';
}

export const api = {
  listWorkspaces: () => request<Workspace[]>('/api/v1/workspaces'),
  createWorkspace: (payload: { name: string; currency?: string; isShared?: boolean }) =>
    request<Workspace>('/api/v1/workspaces', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listAccounts: (workspaceId: string) =>
    request<{ accounts: Account[]; summary: WorkspaceSummary }>(
      '/api/v1/accounts',
      {},
      workspaceId
    ),

  createAccount: (
    workspaceId: string,
    payload: {
      name: string;
      institution: string;
      type: AccountType;
      initialBalanceCents: number;
      creditLimitCents?: number | null;
      closingDay?: number | null;
      dueDay?: number | null;
    }
  ) =>
    request<Account>(
      '/api/v1/accounts',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  updateAccount: (
    workspaceId: string,
    accountId: string,
    payload: {
      name?: string;
      institution?: string;
      creditLimitCents?: number | null;
      closingDay?: number | null;
      dueDay?: number | null;
    }
  ) =>
    request<Account>(
      `/api/v1/accounts/${accountId}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      workspaceId
    ),

  delegateAccount: (
    accountId: string,
    payload: { targetWorkspaceId: string; canWrite: boolean; remove?: boolean }
  ) =>
    request<Account>(`/api/v1/accounts/${accountId}/delegate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reconcileCheck: (
    workspaceId: string,
    accountId: string,
    payload: { actualCents: number; createAdjustment?: boolean; note?: string }
  ) =>
    request<{
      account: Account;
      expectedCents: number;
      actualCents: number;
      diffCents: number;
      adjustmentEntryId: string | null;
    }>(
      `/api/v1/accounts/${accountId}/reconcile-check`,
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  archiveAccount: (workspaceId: string, accountId: string) =>
    request<void>(`/api/v1/accounts/${accountId}`, { method: 'DELETE' }, workspaceId),

  listEnvelopes: (workspaceId: string) =>
    request<Envelope[]>('/api/v1/envelopes', {}, workspaceId),

  createEnvelope: (
    workspaceId: string,
    payload: {
      accountId: string;
      name: string;
      targetAmountCents?: number | null;
      balanceCents?: number;
    }
  ) =>
    request<Envelope>(
      '/api/v1/envelopes',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  updateEnvelope: (
    workspaceId: string,
    envelopeId: string,
    payload: { name?: string; targetAmountCents?: number | null; balanceCents?: number }
  ) =>
    request<Envelope>(
      `/api/v1/envelopes/${envelopeId}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      workspaceId
    ),

  listCategories: (workspaceId: string) =>
    request<Category[]>('/api/v1/categories', {}, workspaceId),

  createCategory: (
    workspaceId: string,
    payload: { name: string; kind?: CategoryKind; color?: string | null }
  ) =>
    request<Category>(
      '/api/v1/categories',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  queryLedger: (workspaceId: string, filters: LedgerQueryFilters = {}) =>
    request<LedgerResult>(`/api/v1/ledger${ledgerQueryString(filters)}`, {}, workspaceId),

  createLedgerEntry: (
    workspaceId: string,
    payload: CreateLedgerPayload | { cli: string }
  ) =>
    request<CreateLedgerResult | TransferResult>(
      '/api/v1/ledger',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  previewCli: (workspaceId: string, cli: string) =>
    request<ParsedCliPreview>(
      '/api/v1/ledger/cli/preview',
      { method: 'POST', body: JSON.stringify({ cli }) },
      workspaceId
    ),

  createTransfer: (workspaceId: string, payload: TransferPayload) =>
    request<TransferResult>(
      '/api/v1/ledger/transfer',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  updateLedgerEntry: (workspaceId: string, entryId: string, payload: UpdateLedgerPayload) =>
    request<LedgerEntry>(
      `/api/v1/ledger/${encodeURIComponent(entryId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
      workspaceId
    ),

  voidLedgerEntry: (workspaceId: string, entryId: string) =>
    request<LedgerEntry>(
      `/api/v1/ledger/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' },
      workspaceId
    ),

  suggestCategory: (workspaceId: string, description: string) =>
    request<CategorySuggestion | null>(
      '/api/v1/categorize/suggest',
      { method: 'POST', body: JSON.stringify({ description }) },
      workspaceId
    ),

  previewImport: (
    workspaceId: string,
    payload: { accountId: string; file: File; bankHint?: string }
  ) => {
    const form = new FormData();
    form.append('accountId', payload.accountId);
    if (payload.bankHint?.trim()) form.append('bankHint', payload.bankHint.trim());
    form.append('file', payload.file, payload.file.name);
    return request<ImportPreviewResult>(
      '/api/v1/imports/preview',
      { method: 'POST', body: form },
      workspaceId
    );
  },

  commitImport: (
    workspaceId: string,
    payload: { accountId: string; rows: ImportCommitRow[] }
  ) =>
    request<ImportCommitResult>(
      '/api/v1/imports/commit',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  listBudgets: (workspaceId: string, month: string) =>
    request<BudgetStatus[]>(
      `/api/v1/budgets?month=${encodeURIComponent(month)}`,
      {},
      workspaceId
    ),

  upsertBudget: (
    workspaceId: string,
    payload: { categoryId: string; monthKey: string; limitCents: number }
  ) =>
    request<BudgetStatus>(
      '/api/v1/budgets',
      { method: 'PUT', body: JSON.stringify(payload) },
      workspaceId
    ),

  copyBudgetsPreviousMonth: (
    workspaceId: string,
    payload: { monthKey: string; overwrite?: boolean }
  ) =>
    request<CopyBudgetsResult>(
      '/api/v1/budgets/copy-previous',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  listRecurringRules: (workspaceId: string, month: string) =>
    request<RecurringRuleWithStatus[]>(
      `/api/v1/recurring?month=${encodeURIComponent(month)}`,
      {},
      workspaceId
    ),

  createRecurringRule: (workspaceId: string, payload: CreateRecurringRulePayload) =>
    request<RecurringRule>(
      '/api/v1/recurring',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  updateRecurringRule: (
    workspaceId: string,
    ruleId: string,
    payload: UpdateRecurringRulePayload
  ) =>
    request<RecurringRule>(
      `/api/v1/recurring/${encodeURIComponent(ruleId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      workspaceId
    ),

  deleteRecurringRule: (workspaceId: string, ruleId: string) =>
    request<void>(
      `/api/v1/recurring/${encodeURIComponent(ruleId)}`,
      { method: 'DELETE' },
      workspaceId
    ),

  payRecurringRule: (workspaceId: string, ruleId: string, monthKey: string) =>
    request<PayRecurringRuleResult>(
      `/api/v1/recurring/${encodeURIComponent(ruleId)}/pay`,
      { method: 'POST', body: JSON.stringify({ monthKey }) },
      workspaceId
    ),

  getProjectionContext: (workspaceId: string) =>
    request<ProjectionContext>('/api/v1/projection/context', {}, workspaceId),

  listProjectionScenarios: (workspaceId: string) =>
    request<ProjectionScenario[]>('/api/v1/projection/scenarios', {}, workspaceId),

  createProjectionScenario: (workspaceId: string, payload: SaveProjectionScenarioPayload) =>
    request<ProjectionScenario>(
      '/api/v1/projection/scenarios',
      { method: 'POST', body: JSON.stringify(payload) },
      workspaceId
    ),

  updateProjectionScenario: (
    workspaceId: string,
    scenarioId: string,
    payload: UpdateProjectionScenarioPayload
  ) =>
    request<ProjectionScenario>(
      `/api/v1/projection/scenarios/${encodeURIComponent(scenarioId)}`,
      { method: 'PUT', body: JSON.stringify(payload) },
      workspaceId
    ),

  deleteProjectionScenario: (workspaceId: string, scenarioId: string) =>
    request<void>(
      `/api/v1/projection/scenarios/${encodeURIComponent(scenarioId)}`,
      { method: 'DELETE' },
      workspaceId
    ),
};
