import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './index.js';

async function runMigrations() {
  const databaseUrl =
    process.env.DATABASE_URL ?? 'postgresql://ifcoin:ifcoin_dev_password@localhost:5432/ifcoin';
  const { db, pool } = createDb(databaseUrl);

  try {
    const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
    await migrate(db, { migrationsFolder });
    console.log('Migrations applied successfully.');
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
