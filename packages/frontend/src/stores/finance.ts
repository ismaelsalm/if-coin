import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  api,
  type Account,
  type AccountType,
  type Envelope,
  type LedgerEntry,
  type Workspace,
  type WorkspaceSummary,
} from '@/lib/api';

const WORKSPACE_STORAGE_KEY = 'ifcoin.activeWorkspaceId';
const THEME_STORAGE_KEY = 'ifcoin.darkMode';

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
  const ledgerEntries = ref<LedgerEntry[]>([]);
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
      const [accRes, envRes, ledRes] = await Promise.all([
        api.listAccounts(wsId),
        api.listEnvelopes(wsId),
        api.listLedger(wsId),
      ]);
      accounts.value = accRes.accounts;
      summary.value = accRes.summary;
      envelopes.value = envRes;
      ledgerEntries.value = ledRes;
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

  return {
    workspaces,
    activeWorkspaceId,
    activeWorkspace,
    accounts,
    summary,
    envelopes,
    ledgerEntries,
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
  };
});
