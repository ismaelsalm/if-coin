import type { AccountType, LedgerEntryType, WorkspaceRole } from '../db/schema.js';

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
}
