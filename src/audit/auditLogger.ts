import type pg from 'pg';
import { getPool } from '../db/pool.js';
import { getLogger } from '../shared/logger.js';
import type { AuditOutcome, AuditTool, AuthContext, Channel } from '../shared/types.js';
import { redactQuery } from './redact.js';

export interface AuditEntry {
  channel: Channel;
  tool: AuditTool;
  auth: AuthContext | null;
  query?: string | null;
  outcome: AuditOutcome;
  resultCount?: number;
  latencyMs: number;
}

/** Writes one audit row. Never stores chunk text or raw keys. Audit failures are logged, not thrown. */
export async function writeAudit(entry: AuditEntry, pool: pg.Pool = getPool()): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO audit_log (team, key_prefix, channel, tool, query, outcome, result_count, latency_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        entry.auth?.team ?? null,
        entry.auth?.keyPrefix ?? null,
        entry.channel,
        entry.tool,
        redactQuery(entry.query),
        entry.outcome,
        entry.resultCount ?? 0,
        Math.max(0, Math.round(entry.latencyMs)),
      ],
    );
  } catch (err) {
    getLogger().error(
      { err: err instanceof Error ? err.message : String(err) },
      'Failed to write audit row',
    );
  }
}

export interface AuditMeta {
  channel: Channel;
  tool: AuditTool;
  auth: AuthContext;
  query?: string | null;
}

/**
 * Runs fn and records exactly one audit row for it (ok / no_results / refused / error).
 * `summarize` maps the result to an outcome without exposing the result to the logger.
 */
export async function withAudit<T>(
  meta: AuditMeta,
  fn: () => Promise<T>,
  summarize: (result: T) => { outcome: AuditOutcome; resultCount: number },
): Promise<T> {
  const started = performance.now();
  try {
    const result = await fn();
    const { outcome, resultCount } = summarize(result);
    await writeAudit({ ...meta, outcome, resultCount, latencyMs: performance.now() - started });
    return result;
  } catch (err) {
    await writeAudit({ ...meta, outcome: 'error', latencyMs: performance.now() - started });
    throw err;
  }
}
