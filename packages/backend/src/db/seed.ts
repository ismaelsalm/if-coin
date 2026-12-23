import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { DEFAULT_CATEGORIES } from './default-categories.js';
import { createDb } from './index.js';
import {
  accounts,
  categories,
  projectionScenarios,
  recurringRules,
  workspaces,
} from './schema.js';
import { DrizzleIfcoinRepository } from '../repositories/drizzle-repo.js';

const DEMO_RECURRING_RULES = [
  { name: 'Salário', kind: 'INCOME', amountCents: 500000, dueDay: 5, categoryName: 'Renda' },
  { name: 'Aluguel', kind: 'EXPENSE', amountCents: 180000, dueDay: 10, categoryName: 'Moradia' },
  {
    name: 'Internet Fibra',
    kind: 'EXPENSE',
    amountCents: 12990,
    dueDay: 15,
    categoryName: 'Moradia',
  },
  {
    name: 'Assinaturas de Streaming',
    kind: 'EXPENSE',
    amountCents: 5590,
    dueDay: 20,
    categoryName: 'Lazer',
  },
] as const;

async function seedDefaultCategories(db: ReturnType<typeof createDb>['db']) {
  const allWorkspaces = await db.select({ id: workspaces.id }).from(workspaces);

  for (const workspace of allWorkspaces) {
    const inserted = await db
      .insert(categories)
      .values(
        DEFAULT_CATEGORIES.map((category) => ({
          id: `cat_${crypto.randomUUID().slice(0, 8)}`,
          workspaceId: workspace.id,
          ...category,
        }))
      )
      .onConflictDoNothing({ target: [categories.workspaceId, categories.name] })
      .returning({ id: categories.id });

    if (inserted.length > 0) {
      console.log(`Seeded ${inserted.length} default categories for workspace ${workspace.id}.`);
    }
  }
}

/**
 * Seeds Part 3 demo data (recurring rules + baseline scenario) for the Personal workspace.
 * Idempotent: existing rules/scenarios with the same name are left untouched.
 */
async function seedPart3Demo(db: ReturnType<typeof createDb>['db']) {
  const [personal] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.name, 'Minhas Finanças'))
    .limit(1);
  if (!personal) return;

  const [checking] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, personal.id), eq(accounts.type, 'CHECKING')))
    .orderBy(asc(accounts.createdAt))
    .limit(1);

  if (checking) {
    const categoryRows = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.workspaceId, personal.id));
    const categoryByName = new Map(categoryRows.map((row) => [row.name, row.id]));
    const existingRules = await db
      .select({ name: recurringRules.name })
      .from(recurringRules)
      .where(eq(recurringRules.workspaceId, personal.id));
    const existingRuleNames = new Set(existingRules.map((row) => row.name));

    for (const rule of DEMO_RECURRING_RULES) {
      if (existingRuleNames.has(rule.name)) continue;
      await db.insert(recurringRules).values({
        id: `rec_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId: personal.id,
        accountId: checking.id,
        categoryId: categoryByName.get(rule.categoryName) ?? null,
        name: rule.name,
        kind: rule.kind,
        amountCents: rule.amountCents,
        dueDay: rule.dueDay,
        isActive: true,
      });
    }
  }

  const [baseline] = await db
    .select({ id: projectionScenarios.id })
    .from(projectionScenarios)
    .where(
      and(eq(projectionScenarios.workspaceId, personal.id), eq(projectionScenarios.name, 'Cenário Base'))
    )
    .limit(1);

  if (!baseline) {
    await db.insert(projectionScenarios).values({
      id: `scn_${crypto.randomUUID().slice(0, 8)}`,
      workspaceId: personal.id,
      name: 'Cenário Base',
      syncAccounts: true,
    });
  }
}

async function seed() {
  const databaseUrl =
    process.env.DATABASE_URL ?? 'postgresql://ifcoin:ifcoin_dev_password@localhost:5432/ifcoin';
  const { db, pool } = createDb(databaseUrl);

  try {
    const repo = new DrizzleIfcoinRepository(db);
    const user = await repo.getDefaultUser();
    const existing = await repo.listWorkspaces(user.id);

    if (existing.length > 0) {
      console.log('Core data already seeded; checking default categories.');
      await seedDefaultCategories(db);
      await seedPart3Demo(db);
      console.log('Seed completed for if-coin.');
      return;
    }

    const personal = await repo.createWorkspace(user.id, {
      name: 'Minhas Finanças',
      currency: 'BRL',
      isShared: false,
    });
    const apart = await repo.createWorkspace(user.id, {
      name: 'Apartamento',
      currency: 'BRL',
      isShared: true,
    });
    await repo.createWorkspace(user.id, {
      name: 'Venture',
      currency: 'BRL',
      isShared: true,
    });

    await repo.createAccount({
      workspaceId: personal.id,
      ownerId: user.id,
      name: 'Nubank Corrente',
      institution: 'Nubank',
      type: 'CHECKING',
      initialBalanceCents: 842000,
    });

    await repo.createAccount({
      workspaceId: personal.id,
      ownerId: user.id,
      name: 'Nubank Cartão Ultravioleta',
      institution: 'Nubank',
      type: 'CREDIT_CARD',
      initialBalanceCents: -215000,
      creditLimitCents: 1200000,
      closingDay: 25,
      dueDay: 5,
    });

    const aptBox = await repo.createAccount({
      workspaceId: personal.id,
      ownerId: user.id,
      name: 'Nubank Caixinha Apartamento',
      institution: 'Nubank',
      type: 'SAVINGS',
      initialBalanceCents: 1000000,
    });

    await repo.delegateAccount(aptBox.id, user.id, {
      targetWorkspaceId: apart.id,
      canWrite: true,
    });

    const xp = await repo.createAccount({
      workspaceId: personal.id,
      ownerId: user.id,
      name: 'XP Investimentos',
      institution: 'XP',
      type: 'INVESTMENT',
      initialBalanceCents: 3373000,
    });

    await repo.createEnvelope(user.id, {
      workspaceId: personal.id,
      accountId: xp.id,
      name: 'Reserva de Emergência',
      targetAmountCents: 3000000,
      balanceCents: 2400000,
    });

    await seedDefaultCategories(db);
    await seedPart3Demo(db);
    console.log('Seed completed for if-coin.');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
