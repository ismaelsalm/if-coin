import { buildApp } from './app.js';
import { createDb } from './db/index.js';
import { DrizzleIfcoinRepository } from './repositories/drizzle-repo.js';
import { MemoryIfcoinRepository } from './repositories/memory-repo.js';

async function main() {
  const useMemory = process.argv.includes('--memory') || process.env.USE_MEMORY_DB === 'true';
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '0.0.0.0';

  let pool: { end: () => Promise<void> } | null = null;
  let repo;

  if (useMemory) {
    console.log('Starting if-coin backend in in-memory mode (--memory).');
    repo = new MemoryIfcoinRepository(true);
  } else {
    const databaseUrl =
      process.env.DATABASE_URL ?? 'postgresql://ifcoin:ifcoin_dev_password@localhost:5432/ifcoin';
    const conn = createDb(databaseUrl);
    pool = conn.pool;
    repo = new DrizzleIfcoinRepository(conn.db);
  }

  const app = buildApp(repo);

  const shutdown = async () => {
    await app.close();
    if (pool) await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port, host });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
