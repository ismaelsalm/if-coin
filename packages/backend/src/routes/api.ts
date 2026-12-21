import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ACCOUNT_TYPES } from '../db/schema.js';
import { computeWorkspaceSummary } from '../domain/finance.js';
import type { IfcoinRepository } from '../repositories/types.js';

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

function getWorkspaceHeader(req: FastifyRequest): string | null {
  const raw = req.headers['x-workspace-id'];
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  return null;
}

export function registerApiRoutes(app: FastifyInstance, repo: IfcoinRepository) {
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

  app.get('/api/v1/ledger', async (req, reply) => {
    const workspaceId = getWorkspaceHeader(req);
    if (!workspaceId) return reply.status(400).send({ error: 'Missing X-Workspace-Id header' });

    const user = await repo.getDefaultUser();
    if (!(await repo.hasWorkspaceAccess(workspaceId, user.id))) {
      return reply.status(403).send({ error: 'Forbidden workspace access' });
    }
    return repo.listLedgerEntries(workspaceId, user.id);
  });
}
