import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { getPool } from '../db/pool.js';
import { TEAMS, type AuthContext, type Team } from '../shared/types.js';

export const KEY_PREFIX_LENGTH = 6;

export function hashKey(rawKey: string): string {
  return createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateRawKey(): string {
  return `ska_${randomBytes(24).toString('base64url')}`;
}

/** Stores only the SHA-256 hash. Returns the raw key once; the caller must not persist or log it. */
export async function createApiKey(
  pool: pg.Pool,
  team: Team,
  label: string,
  opts: { revoked?: boolean } = {},
): Promise<string> {
  const rawKey = generateRawKey();
  await pool.query(
    `INSERT INTO api_keys (key_hash, key_prefix, team, label, revoked_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN now() ELSE NULL END)`,
    [hashKey(rawKey), rawKey.slice(0, KEY_PREFIX_LENGTH), team, label, opts.revoked ?? false],
  );
  return rawKey;
}

/** Hashes the presented key and looks it up (not revoked). Team comes only from the database. */
export async function verifyApiKey(
  rawKey: string | undefined | null,
  pool: pg.Pool = getPool(),
): Promise<AuthContext | null> {
  if (!rawKey || rawKey.length > 256) return null;
  const { rows } = await pool.query<{ team: string; key_prefix: string }>(
    'SELECT team, key_prefix FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL',
    [hashKey(rawKey)],
  );
  const row = rows[0];
  if (!row || !(TEAMS as readonly string[]).includes(row.team)) return null;
  return { team: row.team as Team, keyPrefix: row.key_prefix };
}

/** Revokes every active key whose prefix matches. Returns the number of keys revoked. */
export async function revokeByPrefix(pool: pg.Pool, prefix: string): Promise<number> {
  const result = await pool.query(
    'UPDATE api_keys SET revoked_at = now() WHERE key_prefix = $1 AND revoked_at IS NULL',
    [prefix],
  );
  return result.rowCount ?? 0;
}
