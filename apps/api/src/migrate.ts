import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { QueryTypes, type Transaction } from 'sequelize';
import { db } from './db.js';

const directory = new URL('../db/migrations/', import.meta.url);

async function loadMigrations() {
  const filenames = (await readdir(directory)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  return Promise.all(filenames.map(async (filename) => {
    const sql = (await readFile(new URL(filename, directory), 'utf8')).replace(/\r\n/g, '\n');
    return { filename, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

async function pendingMigrations(migrations: Awaited<ReturnType<typeof loadMigrations>>, transaction?: Transaction) {
  const applied = await db.query<{ filename: string; checksum: string }>(
    'SELECT filename, checksum FROM schema_migrations',
    { type: QueryTypes.SELECT, transaction },
  );
  const byName = new Map(migrations.map((migration) => [migration.filename, migration]));
  for (const entry of applied) {
    if (byName.get(entry.filename)?.checksum !== entry.checksum) {
      throw new Error(`La migración aplicada ${entry.filename} no coincide con el repositorio.`);
    }
    byName.delete(entry.filename);
  }
  return [...byName.values()];
}

export async function assertMigrated() {
  const [table] = await db.query<{ exists: boolean }>(
    "SELECT to_regclass('schema_migrations') IS NOT NULL AS exists", { type: QueryTypes.SELECT },
  );
  if (!table.exists || (await pendingMigrations(await loadMigrations())).length) {
    throw new Error('Hay migraciones pendientes. Ejecutá npm run db:migrate:prod antes de iniciar Shift.');
  }
}

export async function migrate() {
  const migrations = await loadMigrations();
  return db.transaction(async (transaction) => {
    await db.query('SELECT pg_advisory_xact_lock(91164001)', { transaction });
    await db.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `, { transaction });

    const loaded: string[] = [];
    for (const { filename, sql, checksum } of await pendingMigrations(migrations, transaction)) {
      await db.query(sql, { transaction });
      await db.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', {
        bind: [filename, checksum],
        transaction,
      });
      loaded.push(filename);
    }
    return loaded;
  });
}
