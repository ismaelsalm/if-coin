import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  boolean,
  bigint,
  integer,
  timestamp,
  date,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const ACCOUNT_TYPES = [
  'CHECKING',
  'CREDIT_CARD',
  'SAVINGS',
  'INVESTMENT',
  'CASH',
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const WORKSPACE_ROLES = ['OWNER', 'MEMBER', 'VIEWER'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const LEDGER_ENTRY_TYPES = [
  'OPENING_BALANCE',
  'RECONCILIATION_ADJUSTMENT',
  'INCOME',
  'EXPENSE',
  'TRANSFER',
] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const LEDGER_ENTRY_STATUSES = ['CLEARED', 'PENDING', 'VOID'] as const;
export type LedgerEntryStatus = (typeof LEDGER_ENTRY_STATUSES)[number];

export const CATEGORY_KINDS = ['EXPENSE', 'INCOME', 'TRANSFER'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const RECURRING_RULE_KINDS = ['EXPENSE', 'INCOME'] as const;
export type RecurringRuleKind = (typeof RECURRING_RULE_KINDS)[number];

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull().default('BRL'),
  isShared: boolean('is_shared').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<WorkspaceRole>().notNull().default('MEMBER'),
  },
  (table) => [uniqueIndex('workspace_members_ws_user_idx').on(table.workspaceId, table.userId)]
);

export const accounts = pgTable('accounts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  institution: text('institution').notNull(),
  type: text('type').$type<AccountType>().notNull(),
  currency: text('currency').notNull().default('BRL'),
  initialBalanceCents: bigint('initial_balance_cents', { mode: 'number' }).notNull().default(0),
  currentBalanceCents: bigint('current_balance_cents', { mode: 'number' }).notNull().default(0),
  lastCheckedCents: bigint('last_checked_cents', { mode: 'number' }),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  isArchived: boolean('is_archived').notNull().default(false),
  creditLimitCents: bigint('credit_limit_cents', { mode: 'number' }),
  closingDay: integer('closing_day'),
  dueDay: integer('due_day'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accountDelegations = pgTable(
  'account_delegations',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    targetWorkspaceId: text('target_workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    canWrite: boolean('can_write').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('account_delegations_acc_ws_idx').on(table.accountId, table.targetWorkspaceId),
  ]
);

export const envelopes = pgTable('envelopes', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  targetAmountCents: bigint('target_amount_cents', { mode: 'number' }),
  balanceCents: bigint('balance_cents', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').$type<CategoryKind>().notNull().default('EXPENSE'),
    color: text('color'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('categories_workspace_name_idx').on(table.workspaceId, table.name)]
);

export const payeeRules = pgTable(
  'payee_rules',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    normalizedPattern: text('normalized_pattern').notNull(),
    displayPayee: text('display_payee').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    hitCount: integer('hit_count').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payee_rules_workspace_pattern_idx').on(
      table.workspaceId,
      table.normalizedPattern
    ),
  ]
);

export const monthlyBudgets = pgTable(
  'monthly_budgets',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    monthKey: text('month_key').notNull(),
    limitCents: bigint('limit_cents', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('monthly_budgets_ws_category_month_idx').on(
      table.workspaceId,
      table.categoryId,
      table.monthKey
    ),
  ]
);

export const recurringRules = pgTable('recurring_rules', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  kind: text('kind').$type<RecurringRuleKind>().notNull().default('EXPENSE'),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  dueDay: integer('due_day').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const projectionScenarios = pgTable(
  'projection_scenarios',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    syncAccounts: boolean('sync_accounts').notNull().default(true),
    startingCashCents: bigint('starting_cash_cents', { mode: 'number' }).notNull().default(0),
    monthlyEarningsCents: bigint('monthly_earnings_cents', { mode: 'number' }).notNull().default(0),
    monthlySpendingCents: bigint('monthly_spending_cents', { mode: 'number' }).notNull().default(0),
    earningsDeltaCents: bigint('earnings_delta_cents', { mode: 'number' }).notNull().default(0),
    spendingDeltaCents: bigint('spending_delta_cents', { mode: 'number' }).notNull().default(0),
    oneTimeShockCents: bigint('one_time_shock_cents', { mode: 'number' }).notNull().default(0),
    shockMonth: text('shock_month'),
    monthOverridesJson: text('month_overrides_json').notNull().default('{}'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('projection_scenarios_ws_name_idx').on(table.workspaceId, table.name)]
);

export const installmentPlans = pgTable('installment_plans', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  accountId: text('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  description: text('description').notNull(),
  totalAmountCents: bigint('total_amount_cents', { mode: 'number' }).notNull(),
  installmentCount: integer('installment_count').notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  createdById: text('created_by_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    type: text('type').$type<LedgerEntryType>().notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    description: text('description').notNull(),
    createdById: text('created_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    status: text('status').$type<LedgerEntryStatus>().notNull().default('CLEARED'),
    installmentPlanId: text('installment_plan_id').references(() => installmentPlans.id, {
      onDelete: 'cascade',
    }),
    installmentIndex: integer('installment_index'),
    installmentTotal: integer('installment_total'),
    transferGroupId: text('transfer_group_id'),
    externalId: text('external_id'),
    importHash: text('import_hash'),
    attachmentRef: text('attachment_ref'),
    recurringRuleId: text('recurring_rule_id').references(() => recurringRules.id, {
      onDelete: 'set null',
    }),
    recurringMonth: text('recurring_month'),
  },
  (table) => [
    uniqueIndex('ledger_entries_account_import_hash_idx')
      .on(table.accountId, table.importHash)
      .where(sql`${table.importHash} is not null`),
    uniqueIndex('ledger_entries_recurring_rule_month_idx')
      .on(table.recurringRuleId, table.recurringMonth)
      .where(sql`${table.recurringRuleId} is not null and ${table.status} <> 'VOID'`),
  ]
);
