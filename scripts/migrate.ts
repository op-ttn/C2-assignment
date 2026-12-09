import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { closePool, getPool } from '../src/db/pool.js';

// Relative to the working directory (the project root locally, /app in Docker).
const migrationsDir = path.resolve('db/migrations');

/** Runs every .sql file in db/migrations in name order. All files are idempotent. */
export async function runMigrations(pool: pg.Pool = getPool()): Promise<string[]> {
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await pool.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then((files) => console.log(`Applied migrations: ${files.join(', ')}`))
    .catch((err) => {
      console.error('Migration failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
