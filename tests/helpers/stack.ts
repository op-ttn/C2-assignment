import { createApiKey } from '../../src/auth/apiKeys.js';
import { getConfig } from '../../src/config/env.js';
import { getPool } from '../../src/db/pool.js';
import type { Team } from '../../src/shared/types.js';

/** True when Postgres has ingested chunks and Ollama is reachable (needed by integration tests). */
export async function stackAvailable(opts: { needLlm?: boolean } = {}): Promise<boolean> {
  try {
    const { rows } = await getPool().query('SELECT count(*)::int AS n FROM chunks');
    if (!rows[0] || rows[0].n === 0) return false;
    if (opts.needLlm) {
      const res = await fetch(`${getConfig().ollamaBaseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export interface TestKeys {
  hr: string;
  finance: string;
  general: string;
  revoked: string;
}

const LABEL = 'test-suite';

/** Creates throwaway keys for a test run (only hashes are stored). */
export async function createTestKeys(): Promise<TestKeys> {
  const pool = getPool();
  return {
    hr: await createApiKey(pool, 'hr' as Team, LABEL),
    finance: await createApiKey(pool, 'finance' as Team, LABEL),
    general: await createApiKey(pool, 'general' as Team, LABEL),
    revoked: await createApiKey(pool, 'hr' as Team, LABEL, { revoked: true }),
  };
}

export async function deleteTestKeys(): Promise<void> {
  const pool = getPool();
  await pool.query(
    `DELETE FROM audit_log WHERE key_prefix IN (SELECT key_prefix FROM api_keys WHERE label = $1)`,
    [LABEL],
  );
  await pool.query('DELETE FROM api_keys WHERE label = $1', [LABEL]);
}

export async function lastAuditId(): Promise<number> {
  const { rows } = await getPool().query('SELECT COALESCE(max(id), 0)::int AS id FROM audit_log');
  return rows[0].id;
}

export async function auditRowsSince(id: number) {
  const { rows } = await getPool().query(
    'SELECT team, key_prefix, channel, tool, query, outcome, result_count FROM audit_log WHERE id > $1 ORDER BY id',
    [id],
  );
  return rows as {
    team: string | null;
    key_prefix: string | null;
    channel: string;
    tool: string;
    query: string | null;
    outcome: string;
    result_count: number;
  }[];
}
