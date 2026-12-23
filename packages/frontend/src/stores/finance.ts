import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  api,
  type Account,
  type AccountType,
  type BudgetStatus,
  type Category,
  type CategoryKind,
  type CategorySuggestion,
  type CreateLedgerPayload,
  type CreateLedgerResult,
  type CreateRecurringRulePayload,
  type Envelope,
  type ImportCommitResult,
  type ImportCommitRow,
  type ImportPreviewResult,
  type InstallmentGroup,
  type LedgerEntry,
  type LedgerQueryFilters,
  type LedgerTotals,
  type ProjectionContext,
  type ProjectionScenario,
  type RecurringRule,
  type RecurringRuleWithStatus,
  type SaveProjectionScenarioPayload,
  type TransferPayload,
  type TransferResult,
  type UpdateLedgerPayload,
  type UpdateRecurringRulePayload,
  type Workspace,
  type WorkspaceSummary,
} from '@/lib/api';

const WORKSPACE_STORAGE_KEY = 'ifcoin.activeWorkspaceId';
const THEME_STORAGE_KEY = 'ifcoin.darkMode';

export interface LedgerViewFilters {
  month: string;
  accountId: string;
  categoryId: string;
  search: string;
  groupInstallments: boolean;
}

function emptyLedgerFilters(): LedgerViewFilters {
  return { month: '', accountId: '', categoryId: '', search: '', groupInstallments: false };
}

function emptyLedgerTotals(): LedgerTotals {
  return { incomeCents: 0, expenseCents: 0, netCents: 0 };
}

function localMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function emptyProjectionContext(): ProjectionContext {
  return {
    startingCashCents: 0,
    recurringEarningsCents: 0,
    recurringSpendingCents: 0,
    scheduledInstallmentsByMonth: {},
  };
}

function toLedgerQuery(filters: LedgerViewFilters): LedgerQueryFilters {
  return {
    ...(filters.month ? { month: filters.month } : {}),
    ...(filters.accountId ? { accountId: filters.accountId } : {}),
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.search.trim() ? { search: filters.search.trim() } : {}),
    groupInstallments: filters.groupInstallments,
  };
}

export const useFinanceStore = defineStore('finance', () => {
  const workspaces = ref<Workspace[]>([]);
  const activeWorkspaceId = ref<string>(localStorage.getItem(WORKSPACE_STORAGE_KEY) || '');
  const accounts = ref<Account[]>([]);
  const summary = ref<WorkspaceSummary>({
    netWorthCents: 0,
    liquidCashCents: 0,
    creditDebtCents: 0,
    investmentsCents: 0,
  });
  const envelopes = ref<Envelope[]>([]);
  const categories = ref<Category[]>([]);
  const ledgerEntries = ref<LedgerEntry[]>([]);
  const installmentGroups = ref<InstallmentGroup[]>([]);
  const ledgerTotals = ref<LedgerTotals>(emptyLedgerTotals());
  const ledgerFilters = ref<LedgerViewFilters>(emptyLedgerFilters());
  const importPreview = ref<ImportPreviewResult | null>(null);
  const budgetMonth = ref<string>(localMonthKey());
  const budgets = ref<BudgetStatus[]>([]);
  const recurringMonth = ref<string>(localMonthKey());
  const recurringRules = ref<RecurringRuleWithStatus[]>([]);
  const projectionContext = ref<ProjectionContext>(emptyProjectionContext());
  const projectionScenarios = ref<ProjectionScenario[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const darkMode = ref(localStorage.getItem(THEME_STORAGE_KEY) === 'true');

  function applyTheme(isDark: boolean) {
    darkMode.value = isDark;
    localStorage.setItem(THEME_STORAGE_KEY, String(isDark));
    document.documentElement.classList.toggle('dark', isDark);
  }

  function toggleTheme() {
    applyTheme(!darkMode.value);
  }

  const activeWorkspace = computed(
    () => workspaces.value.find((w) => w.id === activeWorkspaceId.value) ?? workspaces.value[0] ?? null
  );

  async function refreshActiveWorkspaceData() {
    const wsId = activeWorkspace.value?.id;
    if (!wsId) return;

    loading.value = true;
    error.value = null;
    try {
      const [accRes, envRes, categoryRes, ledRes, budgetRes, recurringRes, contextRes, scenarioRes] =
        await Promise.all([
          api.listAccounts(wsId),
          api.listEnvelopes(wsId),
          api.listCategories(wsId),
          api.queryLedger(wsId, toLedgerQuery(ledgerFilters.value)),
          api.listBudgets(wsId, budgetMonth.value),
          api.listRecurringRules(wsId, recurringMonth.value),
          api.getProjectionContext(wsId),
          api.listProjectionScenarios(wsId),
        ]);
      accounts.value = accRes.accounts;
      summary.value = accRes.summary;
      envelopes.value = envRes;
      categories.value = categoryRes;
      ledgerEntries.value = ledRes.entries;
      installmentGroups.value = ledRes.installmentGroups;
      ledgerTotals.value = ledRes.totals;
      budgets.value = budgetRes;
      recurringRules.value = recurringRes;
      projectionContext.value = contextRes;
      projectionScenarios.value = scenarioRes;
    } catch (err) {
      error.value = (err as Error).message;
    } finally {
      loading.value = false;
    }
  }

  async function init() {
    applyTheme(darkMode.value);
    loading.value = true;
    error.value = null;
    try {
      workspaces.value = await api.listWorkspaces();
      if (workspaces.value.length > 0) {
        const exists = workspaces.value.some((w) => w.id === activeWorkspaceId.value);
        if (!exists) {
          activeWorkspaceId.value = workspaces.value[0].id;
          localStorage.setItem(WORKSPACE_STORAGE_KEY, activeWorkspaceId.value);
        }
        await refreshActiveWorkspaceData();
      }
    } catch (err) {
      error.value = (err as Error).message;
    } finally {
      loading.value = false;
    }
  }

  async function switchWorkspace(workspaceId: string) {
    if (workspaceId === activeWorkspaceId.value) return;
    activeWorkspaceId.value = workspaceId;
    localStorage.setItem(WORKSPACE_STORAGE_KEY, workspaceId);
    ledgerFilters.value = emptyLedgerFilters();
    importPreview.value = null;
    await refreshActiveWorkspaceData();
  }

  async function createWorkspace(payload: { name: string; currency?: string; isShared?: boolean }) {
    const created = await api.createWorkspace(payload);
    workspaces.value.push(created);
    await switchWorkspace(created.id);
    return created;
  }

  async function createAccount(payload: {
    name: string;
    institution: string;
    type: AccountType;
    initialBalanceCents: number;
    creditLimitCents?: number | null;
    closingDay?: number | null;
    dueDay?: number | null;
  }) {
    if (!activeWorkspace.value) return;
    await api.createAccount(activeWorkspace.value.id, payload);
    await refreshActiveWorkspaceData();
  }

  async function updateAccount(
    accountId: string,
    payload: {
      name?: string;
      institution?: string;
      creditLimitCents?: number | null;
      closingDay?: number | null;
      dueDay?: number | null;
    }
  ) {
    if (!activeWorkspace.value) return;
    await api.updateAccount(activeWorkspace.value.id, accountId, payload);
    await refreshActiveWorkspaceData();
  }

  async function setDelegation(
    accountId: string,
    targetWorkspaceId: string,
    enabled: boolean,
    canWrite = true
  ) {
    await api.delegateAccount(accountId, {
      targetWorkspaceId,
      canWrite,
      remove: !enabled,
    });
    await refreshActiveWorkspaceData();
  }

  async function reconcileAccount(
    accountId: string,
    actualCents: number,
    createAdjustment = false,
    note?: string
  ) {
    if (!activeWorkspace.value) return null;
    const res = await api.reconcileCheck(activeWorkspace.value.id, accountId, {
      actualCents,
      createAdjustment,
      note,
    });
    await refreshActiveWorkspaceData();
    return res;
  }

  async function archiveAccount(accountId: string) {
    if (!activeWorkspace.value) return;
    await api.archiveAccount(activeWorkspace.value.id, accountId);
    await refreshActiveWorkspaceData();
  }

  async function createEnvelope(payload: {
    accountId: string;
    name: string;
    targetAmountCents?: number | null;
    balanceCents?: number;
  }) {
    if (!activeWorkspace.value) return;
    await api.createEnvelope(activeWorkspace.value.id, payload);
    await refreshActiveWorkspaceData();
  }

  async function updateEnvelope(
    envelopeId: string,
    payload: { name?: string; targetAmountCents?: number | null; balanceCents?: number }
  ) {
    if (!activeWorkspace.value) return;
    await api.updateEnvelope(activeWorkspace.value.id, envelopeId, payload);
    await refreshActiveWorkspaceData();
  }

  async function refreshLedger() {
    const wsId = activeWorkspace.value?.id;
    if (!wsId) return;
    error.value = null;
    try {
      const result = await api.queryLedger(wsId, toLedgerQuery(ledgerFilters.value));
      ledgerEntries.value = result.entries;
      installmentGroups.value = result.installmentGroups;
      ledgerTotals.value = result.totals;
    } catch (err) {
      error.value = (err as Error).message;
    }
  }

  async function refreshBudgets() {
    const wsId = activeWorkspace.value?.id;
    if (!wsId) {
      budgets.value = [];
      return;
    }
    error.value = null;
    try {
      budgets.value = await api.listBudgets(wsId, budgetMonth.value);
    } catch (err) {
      error.value = (err as Error).message;
      throw err;
    }
  }

  async function refreshRecurring() {
    const wsId = activeWorkspace.value?.id;
    if (!wsId) {
      recurringRules.value = [];
      return;
    }
    error.value = null;
    try {
      recurringRules.value = await api.listRecurringRules(wsId, recurringMonth.value);
    } catch (err) {
      error.value = (err as Error).message;
      throw err;
    }
  }

  async function refreshProjectionData() {
    const wsId = activeWorkspace.value?.id;
    if (!wsId) {
      projectionContext.value = emptyProjectionContext();
      projectionScenarios.value = [];
      return;
    }
    error.value = null;
    try {
      const [contextRes, scenarioRes] = await Promise.all([
        api.getProjectionContext(wsId),
        api.listProjectionScenarios(wsId),
      ]);
      projectionContext.value = contextRes;
      projectionScenarios.value = scenarioRes;
    } catch (err) {
      error.value = (err as Error).message;
      throw err;
    }
  }

  async function setBudgetMonth(month: string) {
    if (budgetMonth.value === month) return;
    budgetMonth.value = month;
    await refreshBudgets();
  }

  async function setRecurringMonth(month: string) {
    if (recurringMonth.value === month) return;
    recurringMonth.value = month;
    await refreshRecurring();
  }

  async function upsertBudget(payload: {
    categoryId: string;
    monthKey: string;
    limitCents: number;
  }) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    budgetMonth.value = payload.monthKey;
    return runMutation(() => api.upsertBudget(activeWorkspace.value!.id, payload));
  }

  async function copyBudgetsFromPrevious(monthKey: string, overwrite = false) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    budgetMonth.value = monthKey;
    return runMutation(() =>
      api.copyBudgetsPreviousMonth(activeWorkspace.value!.id, { monthKey, overwrite })
    );
  }

  async function createRecurringRule(payload: CreateRecurringRulePayload): Promise<RecurringRule> {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.createRecurringRule(activeWorkspace.value!.id, payload));
  }

  async function updateRecurringRule(
    ruleId: string,
    payload: UpdateRecurringRulePayload
  ): Promise<RecurringRule> {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.updateRecurringRule(activeWorkspace.value!.id, ruleId, payload));
  }

  async function deleteRecurringRule(ruleId: string) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.deleteRecurringRule(activeWorkspace.value!.id, ruleId));
  }

  async function payRecurringRule(ruleId: string, monthKey: string) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    recurringMonth.value = monthKey;
    return runMutation(() => api.payRecurringRule(activeWorkspace.value!.id, ruleId, monthKey));
  }

  async function saveProjectionScenario(
    scenarioId: string | null,
    payload: SaveProjectionScenarioPayload
  ): Promise<ProjectionScenario> {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    const wsId = activeWorkspace.value.id;
    return runMutation(() =>
      scenarioId
        ? api.updateProjectionScenario(wsId, scenarioId, payload)
        : api.createProjectionScenario(wsId, payload)
    );
  }

  async function deleteProjectionScenario(scenarioId: string) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() =>
      api.deleteProjectionScenario(activeWorkspace.value!.id, scenarioId)
    );
  }

  async function setLedgerFilters(patch: Partial<LedgerViewFilters>) {
    ledgerFilters.value = { ...ledgerFilters.value, ...patch };
    await refreshLedger();
  }

  async function resetLedgerFilters() {
    ledgerFilters.value = emptyLedgerFilters();
    await refreshLedger();
  }

  async function runMutation<T>(operation: () => Promise<T>): Promise<T> {
    error.value = null;
    try {
      const result = await operation();
      await refreshActiveWorkspaceData();
      return result;
    } catch (err) {
      error.value = (err as Error).message;
      throw err;
    }
  }

  async function createCategory(payload: {
    name: string;
    kind?: CategoryKind;
    color?: string | null;
  }) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.createCategory(activeWorkspace.value!.id, payload));
  }

  async function createLedgerEntry(payload: CreateLedgerPayload | { cli: string }) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.createLedgerEntry(activeWorkspace.value!.id, payload));
  }

  async function runCli(command: string) {
    return createLedgerEntry({ cli: command });
  }

  async function updateLedgerEntry(entryId: string, payload: UpdateLedgerPayload) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.updateLedgerEntry(activeWorkspace.value!.id, entryId, payload));
  }

  async function voidLedgerEntry(entryId: string) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.voidLedgerEntry(activeWorkspace.value!.id, entryId));
  }

  async function createTransfer(payload: TransferPayload) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    return runMutation(() => api.createTransfer(activeWorkspace.value!.id, payload));
  }

  async function suggestCategory(description: string): Promise<CategorySuggestion | null> {
    if (!activeWorkspace.value || !description.trim()) return null;
    return api.suggestCategory(activeWorkspace.value.id, description);
  }

  async function previewImport(file: File, accountId: string, bankHint?: string) {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    error.value = null;
    try {
      importPreview.value = await api.previewImport(activeWorkspace.value.id, {
        file,
        accountId,
        ...(bankHint ? { bankHint } : {}),
      });
      return importPreview.value;
    } catch (err) {
      error.value = (err as Error).message;
      throw err;
    }
  }

  async function commitImport(accountId: string, rows: ImportCommitRow[]): Promise<ImportCommitResult> {
    if (!activeWorkspace.value) throw new Error('No active workspace');
    const result = await runMutation(() =>
      api.commitImport(activeWorkspace.value!.id, { accountId, rows })
    );
    importPreview.value = null;
    return result;
  }

  function clearImportPreview() {
    importPreview.value = null;
  }

  return {
    workspaces,
    activeWorkspaceId,
    activeWorkspace,
    accounts,
    summary,
    envelopes,
    categories,
    ledgerEntries,
    installmentGroups,
    ledgerTotals,
    ledgerFilters,
    importPreview,
    budgetMonth,
    budgets,
    recurringMonth,
    recurringRules,
    projectionContext,
    projectionScenarios,
    loading,
    error,
    darkMode,
    toggleTheme,
    init,
    refreshActiveWorkspaceData,
    switchWorkspace,
    createWorkspace,
    createAccount,
    updateAccount,
    setDelegation,
    reconcileAccount,
    archiveAccount,
    createEnvelope,
    updateEnvelope,
    refreshLedger,
    refreshBudgets,
    refreshRecurring,
    refreshProjectionData,
    setBudgetMonth,
    setRecurringMonth,
    upsertBudget,
    copyBudgetsFromPrevious,
    createRecurringRule,
    updateRecurringRule,
    deleteRecurringRule,
    payRecurringRule,
    saveProjectionScenario,
    deleteProjectionScenario,
    setLedgerFilters,
    resetLedgerFilters,
    createCategory,
    createLedgerEntry,
    runCli,
    updateLedgerEntry,
    voidLedgerEntry,
    createTransfer,
    suggestCategory,
    previewImport,
    commitImport,
    clearImportPreview,
  };
});
