import crypto from 'node:crypto';
import { DEFAULT_CATEGORIES } from './default-categories.js';
import { createDb } from './index.js';
import { categories, workspaces } from './schema.js';
import { DrizzleIfcoinRepository } from '../repositories/drizzle-repo.js';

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
    console.log('Seed completed for if-coin.');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
