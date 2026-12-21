export type AccountType = 'CHECKING' | 'CREDIT_CARD' | 'SAVINGS' | 'INVESTMENT' | 'CASH';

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
  type: string;
  amountCents: number;
  description: string;
  createdById: string;
  createdAt: string;
}

async function request<T>(url: string, options: RequestInit = {}, workspaceId?: string): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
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

  listLedger: (workspaceId: string) =>
    request<LedgerEntry[]>('/api/v1/ledger', {}, workspaceId),
};
