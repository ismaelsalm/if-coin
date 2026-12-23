import { sql } from 'drizzle-orm';
import { createDb } from './index.js';

async function run() {
  const databaseUrl =
    process.env.DATABASE_URL ?? 'postgresql://ifcoin:ifcoin_dev_password@localhost:5432/ifcoin';
  const { db, pool } = createDb(databaseUrl);

  try {
    console.warn('Clearing ALL if-coin data (workspaces, accounts, ledger, budgets, rules, scenarios)...');
    await db.execute(sql`
      TRUNCATE TABLE
        "users",
        "workspaces",
        "workspace_members",
        "accounts",
        "account_delegations",
        "envelopes",
        "categories",
        "payee_rules",
        "installment_plans",
        "ledger_entries",
        "monthly_budgets",
        "recurring_rules",
        "projection_scenarios"
      RESTART IDENTITY CASCADE
    `);
    console.log('All if-coin data cleared. Open Configurações to create your first workspace.');
  } finally {
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Database clean failed:', err);
  process.exit(1);
});
