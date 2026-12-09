import pg from 'pg';
import { getConfig } from '../config/env.js';

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: getConfig().databaseUrl, max: 10 });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

/** Format a number[] as a pgvector literal, e.g. "[0.1,0.2]". */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(',')}]`;
}
