import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ACCOUNT_TYPES, CATEGORY_KINDS } from '../db/schema.js';
import { CliParseError, parseCliCommand } from '../domain/cli-parser.js';
import { computeWorkspaceSummary } from '../domain/finance.js';
import { parseStatementFile } from '../domain/importer/registry.js';
import { StatementParseError } from '../domain/importer/types.js';
import type { IfcoinRepository } from '../repositories/types.js';
import { RepositoryError } from '../repositories/types.js';

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  isShared: z.boolean().optional(),
});

const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(100),
  institution: z.string().trim().min(1).max(80),
  type: z.enum(ACCOUNT_TYPES),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  initialBalanceCents: z.number().int().safe(),
  creditLimitCents: z.number().int().safe().nonnegative().nullable().optional(),
  closingDay: z.number().int().min(1).max(31).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
});

const updateAccountSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  institution: z.string().trim().min(1).max(80).optional(),
  creditLimitCents: z.number().int().safe().nonnegative().nullable().optional(),
  closingDay: z.number().int().min(1).max(31).nullable().optional(),
  dueDay: z.number().int().min(1).max(31).nullable().optional(),
});

const delegateSchema = z.object({
  targetWorkspaceId: z.string().min(1),
  canWrite: z.boolean().default(false),
  remove: z.boolean().optional(),
});

const reconcileCheckSchema = z.object({
  actualCents: z.number().int().safe(),
  createAdjustment: z.boolean().optional(),
  note: z.string().max(200).optional(),
});

const createEnvelopeSchema = z.object({
  accountId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  targetAmountCents: z.number().int().safe().nonnegative().nullable().optional(),
  balanceCents: z.number().int().safe().nonnegative().optional(),
});

const updateEnvelopeSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  targetAmountCents: z.number().int().safe().nonnegative().nullable().optional(),
  balanceCents: z.number().int().safe().nonnegative().optional(),
});

const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(CATEGORY_KINDS).optional(),
  color: z.string().trim().max(32).nullable().optional(),
});

const mutableLedgerStatusSchema = z.enum(['CLEARED', 'PENDING']);

const createLedgerEntrySchema = z.object({
  accountId: z.string().trim().min(1),
  type: z.enum(['INCOME', 'EXPENSE']).optional(),
  amountCents: z.number().int().safe(),
  description: z.string().trim().min(1).max(1000),
  categoryId: z.string().trim().min(1).nullable().optional(),
  occurredAt: z.string().trim().min(1).optional(),
  status: mutableLedgerStatusSchema.optional(),
  attachmentRef: z.string().trim().max(2048).nullable().optional(),
  installmentCount: z.number().int().safe().min(1).optional(),
});

const createLedgerBodySchema = z.union([
  z.object({ cli: z.string().trim().min(1).max(1000) }),
  createLedgerEntrySchema,
]);

const cliPreviewSchema = z.object({
  cli: z.string().trim().min(1).max(1000),
});

const ledgerQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, 'month must use YYYY-MM format')
    .optional(),
  accountId: z.string().trim().min(1).optional(),
  categoryId: z.string().trim().min(1).optional(),
  search: z.string().trim().max(200).optional(),
  groupInstallments: z.enum(['true', 'false']).optional(),
});

const updateLedgerEntrySchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    description: z.string().trim().min(1).max(1000).optional(),
    categoryId: z.string().trim().min(1).nullable().optional(),
    amountCents: z.number().int().safe().optional(),
    status: mutableLedgerStatusSchema.optional(),
    occurredAt: z.string().trim().min(1).optional(),
    attachmentRef: z.string().trim().max(2048).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one ledger field must be provided',
  });

const createTransferSchema = z.object({
  fromAccountId: z.string().trim().min(1),
  toAccountId: z.string().trim().min(1),
  amountCents: z.number().int().safe().positive(),
  occurredAt: z.string().trim().min(1).optional(),
  description: z.string().trim().min(1).max(1000).optional(),
  status: mutableLedgerStatusSchema.optional(),
});

const suggestCategorySchema = z.object({
  description: z.string().trim().max(2000),
});

const commitImportSchema = z.object({
  accountId: z.string().trim().min(1),
  rows: z
    .array(
      z.object({
        occurredDateISO: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, 'occurredDateISO must use YYYY-MM-DD'),
        description: z.string().trim().min(1).max(2000),
        amountCents: z.number().int().safe(),
        externalId: z.string().trim().max(500).nullable().optional(),
        categoryId: z.string().trim().min(1).nullable().optional(),
      })
    )
    .min(1)
    .max(5000),
});

const monthKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/, 'month must use YYYY-MM format');

const budgetsQuerySchema = z.object({
  month: monthKeySchema.optional(),
});

const upsertBudgetSchema = z.object({
  categoryId: z.string().trim().min(1),
  monthKey: monthKeySchema,
  limitCents: z.number().int().safe().nonnegative(),
});

const copyPreviousBudgetsSchema = z.object({
  monthKey: monthKeySchema,
  overwrite: z.boolean().optional(),
});

const recurringKindSchema = z.enum(['EXPENSE', 'INCOME']);

const createRecurringSchema = z.object({
  accountId: z.string().trim().min(1),
  categoryId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  kind: recurringKindSchema.optional(),
  amountCents: z.number().int().safe().positive(),
  dueDay: z.number().int().min(1).max(31),
  isActive: z.boolean().optional(),
});

const updateRecurringSchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    categoryId: z.string().trim().min(1).nullable().optional(),
    name: z.string().trim().min(1).max(120).optional(),
    kind: recurringKindSchema.optional(),
    amountCents: z.number().int().safe().positive().optional(),
    dueDay: z.number().int().min(1).max(31).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one recurring field must be provided',
  });

const recurringQuerySchema = z.object({
  month: monthKeySchema.optional(),
});

const payRecurringSchema = z.object({
  monthKey: monthKeySchema,
});

const monthlyOverrideSchema = z
  .object({
    startCents: z.number().int().safe().optional(),
    earningsCents: z.number().int().safe().optional(),
    plannedSpendCents: z.number().int().safe().optional(),
    installmentsCents: z.number().int().safe().optional(),
    simulationDeltaCents: z.number().int().safe().optional(),
  })
  .strict();

const monthOverridesSchema = z.record(monthKeySchema, monthlyOverrideSchema);

const saveScenarioSchema = z.object({
  name: z.string().trim().min(1).max(100),
  syncAccounts: z.boolean().optional(),
  startingCashCents: z.number().int().safe().optional(),
  monthlyEarningsCents: z.number().int().safe().optional(),
  monthlySpendingCents: z.number().int().safe().optional(),
  earningsDeltaCents: z.number().int().safe().optional(),
  spendingDeltaCents: z.number().int().safe().optional(),
  oneTimeShockCents: z.number().int().safe().optional(),
  shockMonth: monthKeySchema.nullable().optional(),
  overrides: monthOverridesSchema.optional(),
});

const updateScenarioSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    syncAccounts: z.boolean().optional(),
    startingCashCents: z.number().int().safe().optional(),
    monthlyEarningsCents: z.number().int().safe().optional(),
    monthlySpendingCents: z.number().int().safe().optional(),
    earningsDeltaCents: z.number().int().safe().optional(),
    spendingDeltaCents: z.number().int().safe().optional(),
    oneTimeShockCents: z.number().int().safe().optional(),
    shockMonth: monthKeySchema.nullable().optional(),
    overrides: monthOverridesSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one scenario field must be provided',
  });

function getWorkspaceHeader(req: FastifyRequest): string | null {
  const raw = req.headers['x-workspace-id'];
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  return null;
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Resolves the active workspace header and verifies membership.
 * Sends the 400/403 response itself and returns null when access is not allowed.
 */
async function resolveWorkspaceContext(
  req: FastifyRequest,
  reply: FastifyReply,
  repo: IfcoinRepository
): Promise<{ workspaceId: string; userId: string } | null> {
  const workspaceId = getWorkspaceHeader(req);
  if (!workspaceId) {
    reply.status(400).send({ error: 'Missing X-Workspace-Id header' });
    return null;
  }
  const user = await repo.getDefaultUser();
  if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
    reply.status(403).send({ error: 'Forbidden workspace access' });
    return null;
  }
  return { workspaceId, userId: user.id };
}

async function readStatementUpload(req: FastifyRequest): Promise<{
  buffer: Buffer;
  filename: string;
  accountId: string;
  bankHint: string | null;
}> {
  if (!req.isMultipart()) {
    throw new RepositoryError('VALIDATION', 'Expected a multipart/form-data statement upload');
  }

  let buffer: Buffer | null = null;
  let filename = '';
  let accountId = '';
  let bankHint = '';

  for await (const part of req.parts()) {
    if (part.type === 'file') {
      if (buffer) {
        part.file.resume();
        throw new RepositoryError('VALIDATION', 'Upload exactly one statement file');
      }
      filename = part.filename.split(/[\\/]/).pop() ?? part.filename;
      buffer = await part.toBuffer();
    } else if (part.fieldname === 'accountId') {
      accountId = String(part.value);
    } else if (part.fieldname === 'bankHint') {
      bankHint = String(part.value);
    }
  }

  if (!buffer || !filename) {
    throw new RepositoryError('VALIDATION', 'A statement file is required');
  }
  if (!accountId.trim()) {
    throw new RepositoryError('VALIDATION', 'accountId is required');
  }
  return {
    buffer,
    filename,
    accountId: accountId.trim(),
    bankHint: bankHint.trim() || null,
  };
}

export function registerApiRoutes(app: FastifyInstance, repo: IfcoinRepository) {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof RepositoryError) {
      return reply.status(error.statusCode).send({ error: error.message, code: error.code });
    }
    if (error instanceof CliParseError) {
      return reply.status(400).send({ error: error.message, code: 'INVALID_CLI' });
    }
    if (error instanceof StatementParseError) {
      return reply.status(error.code === 'UNRECOGNIZED_LAYOUT' ? 422 : 400).send({
        error: error.message,
        code: error.code,
      });
    }
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return reply
        .status(statusCode)
        .send({ error: error instanceof Error ? error.message : 'Request failed' });
    }
    request.log.error({ err: error }, 'Unhandled request error');
    return reply.status(500).send({ error: 'Internal server error' });
  });

  app.get('/api/v1/health', async () => {
    return { status: 'ok', app: 'if-coin' };
  });

  app.get('/api/v1/me', async () => {
    return repo.getDefaultUser();
  });

  app.get('/api/v1/workspaces', async () => {
    const user = await repo.getDefaultUser();
    return repo.listWorkspaces(user.id);
  });

  app.post('/api/v1/workspaces', async (req, reply) => {
    const parsed = createWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid workspace payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    const ws = await repo.createWorkspace(user.id, parsed.data);
    return reply.status(201).send(ws);
  });

  app.get<{ Params: { id: string } }>('/api/v1/workspaces/:id', async (req, reply) => {
    const user = await repo.getDefaultUser();
    const ws = await repo.getWorkspace(req.params.id, user.id);
    if (!ws) return reply.status(404).send({ error: 'Workspace not found' });

    const accounts = await repo.listAccounts(ws.id, user.id);
    const summary = computeWorkspaceSummary(accounts);
    return { workspace: ws, summary };
  });

  app.get('/api/v1/accounts', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    const accounts = await repo.listAccounts(workspaceId, user.id);
    const summary = computeWorkspaceSummary(accounts);
    return { accounts, summary };
  });

  app.post('/api/v1/accounts', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid account payload', details: parsed.error.issues });
    }

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }

    try {
      const account = await repo.createAccount({
        ...parsed.data,
        workspaceId,
        ownerId: user.id,
      });
      return reply.status(201).send(account);
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message });
    }
  });

  app.put<{ Params: { id: string } }>('/api/v1/accounts/:id', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = updateAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid account update', details: parsed.error.issues });
    }

    const user = await repo.getDefaultUser();
    const updated = await repo.updateAccount(req.params.id, workspaceId, user.id, parsed.data);
    if (!updated) return reply.status(404).send({ error: 'Account not found or not owned by active workspace' });
    return updated;
  });

  app.post<{ Params: { id: string } }>('/api/v1/accounts/:id/delegate', async (req, reply) => {
    const parsed = delegateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid delegation payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    const updated = await repo.delegateAccount(req.params.id, user.id, parsed.data);
    if (!updated) return reply.status(404).send({ error: 'Account or target workspace not accessible' });
    return updated;
  });

  app.post<{ Params: { id: string } }>(
    '/api/v1/accounts/:id/reconcile-check',
    async (req, reply) => {
      const workspaceId = getWorkspaceHeader(req);
      if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

      const parsed = reconcileCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Invalid reconciliation payload', details: parsed.error.issues });
      }

      const user = await repo.getDefaultUser();
      const result = await repo.reconcileCheck(req.params.id, workspaceId, user.id, parsed.data);
      if (!result) return reply.status(404).send({ error: 'Account not found' });
      return result;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/v1/accounts/:id', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    const ok = await repo.archiveAccount(req.params.id, workspaceId, user.id);
    if (!ok) return reply.status(404).send({ error: 'Account not found or not owned by active workspace' });
    return reply.status(204).send();
  });

  app.get('/api/v1/envelopes', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.listEnvelopes(workspaceId, user.id);
  });

  app.post('/api/v1/envelopes', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = createEnvelopeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid envelope payload', details: parsed.error.issues });
    }

    const user = await repo.getDefaultUser();
    try {
      const env = await repo.createEnvelope(user.id, { ...parsed.data, workspaceId });
      return reply.status(201).send(env);
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message });
    }
  });

  app.put<{ Params: { id: string } }>('/api/v1/envelopes/:id', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = updateEnvelopeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid envelope update', details: parsed.error.issues });
    }

    const user = await repo.getDefaultUser();
    const updated = await repo.updateEnvelope(req.params.id, workspaceId, user.id, parsed.data);
    if (!updated) return reply.status(404).send({ error: 'Envelope not found' });
    return updated;
  });

  app.get('/api/v1/categories', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.listCategories(workspaceId, user.id);
  });

  app.post('/api/v1/categories', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = createCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid category payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    const created = await repo.createCategory(workspaceId, user.id, parsed.data);
    return reply.status(201).send(created);
  });

  app.get('/api/v1/ledger', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = ledgerQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid ledger filters', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.queryLedger(workspaceId, user.id, {
      ...(parsed.data.month ? { month: parsed.data.month } : {}),
      ...(parsed.data.accountId ? { accountId: parsed.data.accountId } : {}),
      ...(parsed.data.categoryId ? { categoryId: parsed.data.categoryId } : {}),
      ...(parsed.data.search ? { search: parsed.data.search } : {}),
      groupInstallments: parsed.data.groupInstallments === 'true',
    });
  });

  app.post('/api/v1/ledger', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = createLedgerBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid ledger payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }

    if ('cli' in parsed.data) {
      const accounts = await repo.listAccounts(workspaceId, user.id);
      const categories = await repo.listCategories(workspaceId, user.id);
      const command = parseCliCommand(parsed.data.cli, accounts, categories);

      if (command.kind === 'TRANSFER') {
        if (
          !command.fromAccountId ||
          !command.toAccountId ||
          command.amountCents === null
        ) {
          throw new CliParseError('Transfer command is missing accounts or amount');
        }
        const result = await repo.createTransfer(user.id, {
          workspaceId,
          fromAccountId: command.fromAccountId,
          toAccountId: command.toAccountId,
          amountCents: command.amountCents,
          description: command.description,
        });
        return reply.status(201).send(result);
      }

      const amountCents =
        command.kind === 'SINGLE' ? command.amountCents : command.totalCents;
      if (!command.accountId || amountCents === null) {
        throw new CliParseError('Entry command is missing an account or amount');
      }
      const result = await repo.createLedgerEntry(user.id, {
        workspaceId,
        accountId: command.accountId,
        type: command.type === 'INCOME' ? 'INCOME' : 'EXPENSE',
        amountCents,
        description: command.description,
        categoryId: command.categoryId,
        installmentCount: command.installmentCount,
      });
      return reply.status(201).send(result);
    }

    const result = await repo.createLedgerEntry(user.id, {
      workspaceId,
      ...parsed.data,
    });
    return reply.status(201).send(result);
  });

  app.post('/api/v1/ledger/transfer', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = createTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid transfer payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    const result = await repo.createTransfer(user.id, { workspaceId, ...parsed.data });
    return reply.status(201).send(result);
  });

  app.post('/api/v1/ledger/cli/preview', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = cliPreviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid CLI preview payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    const accounts = await repo.listAccounts(workspaceId, user.id);
    const categoryRows = await repo.listCategories(workspaceId, user.id);
    return parseCliCommand(parsed.data.cli, accounts, categoryRows);
  });

  app.patch<{ Params: { id: string } }>('/api/v1/ledger/:id', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = updateLedgerEntrySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid ledger update', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.updateLedgerEntry(req.params.id, workspaceId, user.id, parsed.data);
  });

  app.delete<{ Params: { id: string } }>('/api/v1/ledger/:id', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.voidLedgerEntry(req.params.id, workspaceId, user.id);
  });

  app.post('/api/v1/categorize/suggest', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = suggestCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid suggestion payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    if (!parsed.data.description) return null;
    return repo.suggestCategory(workspaceId, user.id, parsed.data.description);
  });

  app.post('/api/v1/imports/preview', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }

    const upload = await readStatementUpload(req);
    const parsedFile = await parseStatementFile(upload.buffer, upload.filename, upload.bankHint);
    const preview = await repo.previewImport(
      workspaceId,
      user.id,
      upload.accountId,
      parsedFile.rows
    );
    return {
      ...preview,
      adapterId: parsedFile.adapter.id,
      filename: upload.filename,
    };
  });

  app.post('/api/v1/imports/commit', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const parsed = commitImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid import commit payload', details: parsed.error.issues });
    }
    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    const result = await repo.commitImport(user.id, {
      workspaceId,
      accountId: parsed.data.accountId,
      rows: parsed.data.rows.map((row) => ({ ...row, externalId: row.externalId ?? null })),
    });
    return reply.status(201).send(result);
  });

  // -------------------------------------------------------------------------
  // Part 3 — Monthly budgets
  // -------------------------------------------------------------------------

  app.get('/api/v1/budgets', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = budgetsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid budget filters', details: parsed.error.issues });
    }
    return repo.listBudgets(
      context.workspaceId,
      context.userId,
      parsed.data.month ?? currentMonthKey()
    );
  });

  app.put('/api/v1/budgets', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = upsertBudgetSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid budget payload', details: parsed.error.issues });
    }
    return repo.upsertBudget(context.workspaceId, context.userId, parsed.data);
  });

  app.post('/api/v1/budgets/copy-previous', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = copyPreviousBudgetsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .status(400)
        .send({ error: 'Invalid copy-previous payload', details: parsed.error.issues });
    }
    return repo.copyBudgetsFromPreviousMonth(context.workspaceId, context.userId, parsed.data);
  });

  // -------------------------------------------------------------------------
  // Part 3 — Recurring rules
  // -------------------------------------------------------------------------

  app.get('/api/v1/recurring', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = recurringQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid recurring filters', details: parsed.error.issues });
    }
    return repo.listRecurringRules(context.workspaceId, context.userId, parsed.data.month);
  });

  app.post('/api/v1/recurring', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = createRecurringSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid recurring payload', details: parsed.error.issues });
    }
    const created = await repo.createRecurringRule(context.workspaceId, context.userId, parsed.data);
    return reply.status(201).send(created);
  });

  app.put<{ Params: { id: string } }>('/api/v1/recurring/:id', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = updateRecurringSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .status(400)
        .send({ error: 'Invalid recurring update', details: parsed.error.issues });
    }
    const updated = await repo.updateRecurringRule(
      req.params.id,
      context.workspaceId,
      context.userId,
      parsed.data
    );
    if (!updated) return reply.status(404).send({ error: 'Recurring rule not found' });
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/recurring/:id', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const deleted = await repo.deleteRecurringRule(
      req.params.id,
      context.workspaceId,
      context.userId
    );
    if (!deleted) return reply.status(404).send({ error: 'Recurring rule not found' });
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/v1/recurring/:id/pay', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = payRecurringSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid recurring pay payload', details: parsed.error.issues });
    }
    const result = await repo.payRecurringRule(
      req.params.id,
      context.workspaceId,
      context.userId,
      parsed.data.monthKey
    );
    return reply.status(201).send(result);
  });

  // -------------------------------------------------------------------------
  // Part 3 — Projection context & saved scenarios
  // -------------------------------------------------------------------------

  app.get('/api/v1/projection/context', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    return repo.getProjectionContext(context.workspaceId, context.userId);
  });

  app.get('/api/v1/projection/scenarios', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    return repo.listProjectionScenarios(context.workspaceId, context.userId);
  });

  app.post('/api/v1/projection/scenarios', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = saveScenarioSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid scenario payload', details: parsed.error.issues });
    }
    const scenario = await repo.createProjectionScenario(
      context.workspaceId,
      context.userId,
      parsed.data
    );
    return reply.status(201).send(scenario);
  });

  app.put<{ Params: { id: string } }>('/api/v1/projection/scenarios/:id', async (req, reply) => {
    const context = await resolveWorkspaceContext(req, reply, repo);
    if (!context) return reply;
    const parsed = updateScenarioSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .status(400)
        .send({ error: 'Invalid scenario update', details: parsed.error.issues });
    }
    const updated = await repo.updateProjectionScenario(
      req.params.id,
      context.workspaceId,
      context.userId,
      parsed.data
    );
    if (!updated) return reply.status(404).send({ error: 'Scenario not found' });
    return updated;
  });

  app.delete<{ Params: { id: string } }>(
    '/api/v1/projection/scenarios/:id',
    async (req, reply) => {
      const context = await resolveWorkspaceContext(req, reply, repo);
      if (!context) return reply;
      const deleted = await repo.deleteProjectionScenario(
        req.params.id,
        context.workspaceId,
        context.userId
      );
      if (!deleted) return reply.status(404).send({ error: 'Scenario not found' });
      return reply.status(204).send();
    }
  );
}
