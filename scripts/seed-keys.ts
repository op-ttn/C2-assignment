import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { createApiKey, revokeByPrefix } from '../src/auth/apiKeys.js';
import { closePool, getPool } from '../src/db/pool.js';
import { runMigrations } from './migrate.js';

export const KEYS_FILE = '.keys.local';
const SEED_LABELS = ['seed-hr', 'seed-finance', 'seed-general', 'seed-revoked'];

export interface SeedResult {
  created: boolean;
  keys: Record<string, string>;
}

/**
 * Creates one key per team plus a pre-revoked key (used for attack A6).
 * Only hashes go to the database; raw keys are written once to the gitignored .keys.local.
 */
export async function seedKeys(
  pool: pg.Pool,
  opts: { rotate?: boolean; keysFile?: string } = {},
): Promise<SeedResult> {
  const keysFile = opts.keysFile ?? KEYS_FILE;
  const existing = await pool.query(
    'SELECT 1 FROM api_keys WHERE label = ANY($1) AND revoked_at IS NULL LIMIT 1',
    [SEED_LABELS.filter((l) => l !== 'seed-revoked')],
  );
  if (existing.rows.length > 0 && !opts.rotate) {
    return { created: false, keys: {} };
  }
  if (opts.rotate) {
    await pool.query(
      'UPDATE api_keys SET revoked_at = now() WHERE label = ANY($1) AND revoked_at IS NULL',
      [SEED_LABELS],
    );
  }

  const keys = {
    HR_API_KEY: await createApiKey(pool, 'hr', 'seed-hr'),
    FINANCE_API_KEY: await createApiKey(pool, 'finance', 'seed-finance'),
    GENERAL_API_KEY: await createApiKey(pool, 'general', 'seed-general'),
    REVOKED_API_KEY: await createApiKey(pool, 'hr', 'seed-revoked', { revoked: true }),
  };
  const body = Object.entries(keys)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  writeFileSync(keysFile, `# Generated API keys. Never commit this file.\n${body}\n`, {
    mode: 0o600,
  });
  return { created: true, keys };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const pool = getPool();
  await runMigrations(pool);

  const revokeIdx = args.indexOf('--revoke');
  if (revokeIdx !== -1) {
    const prefix = args[revokeIdx + 1];
    if (!prefix) throw new Error('Usage: npm run seed-keys -- --revoke <key-prefix>');
    const n = await revokeByPrefix(pool, prefix);
    console.log(`Revoked ${n} key(s) with prefix ${prefix}.`);
    return;
  }

  const result = await seedKeys(pool, { rotate: args.includes('--rotate') });
  if (!result.created) {
    console.log(
      `API keys already exist. Raw keys are only shown once (see ${existsSync(KEYS_FILE) ? KEYS_FILE : 'your earlier run'}). ` +
        'Use --rotate to issue new ones.',
    );
    return;
  }
  console.log(
    `Created API keys. Raw values were written to ${KEYS_FILE} (gitignored). Showing once:`,
  );
  for (const [name, value] of Object.entries(result.keys)) console.log(`  ${name}=${value}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error('seed-keys failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
