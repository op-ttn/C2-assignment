import type pg from 'pg';
import { embeddingModelId, getConfig } from '../config/env.js';
import { getPool, toVectorLiteral } from '../db/pool.js';
import { embedQuery } from '../ingestion/embedder.js';
import { EmbeddingMismatchError } from '../shared/errors.js';
import type { DocTeam } from '../shared/types.js';

export interface Candidate {
  chunkId: number;
  docId: string;
  title: string;
  section: string;
  sectionId: string;
  version: string;
  date: string;
  content: string;
  /** Cosine similarity from pgvector (rough recall signal only). */
  similarity: number;
}

/** Vectors from different embedding models are not comparable, so refuse to search on a mismatch. */
export async function assertEmbeddingModelMatches(pool: pg.Pool = getPool()): Promise<void> {
  const configured = embeddingModelId(getConfig());
  const { rows } = await pool.query<{ embedding_model: string }>(
    'SELECT embedding_model FROM chunks WHERE embedding_model <> $1 LIMIT 1',
    [configured],
  );
  if (rows[0]) throw new EmbeddingMismatchError(configured, rows[0].embedding_model);
}

/**
 * Access control happens here, inside the WHERE clause: rows the caller may not see are never
 * fetched, so they cannot reach the reranker, the LLM or the response.
 */
export async function vectorSearch(
  query: string,
  allowedTeams: DocTeam[],
  limit: number = getConfig().retrieval.vectorTopK,
  pool: pg.Pool = getPool(),
): Promise<Candidate[]> {
  await assertEmbeddingModelMatches(pool);
  const vector = await embedQuery(query);
  const { rows } = await pool.query(
    `SELECT c.id, c.doc_id, d.title, c.section_path, c.section_id, c.version,
            to_char(c.doc_date, 'YYYY-MM-DD') AS doc_date, c.content,
            1 - (c.embedding <=> $2::vector) AS similarity
       FROM chunks c
       JOIN documents d ON d.doc_id = c.doc_id AND d.version = c.version
      WHERE c.team = ANY($1) AND c.is_latest
      ORDER BY c.embedding <=> $2::vector
      LIMIT $3`,
    [allowedTeams, toVectorLiteral(vector), limit],
  );
  return rows.map((r) => ({
    chunkId: Number(r.id),
    docId: r.doc_id,
    title: r.title,
    section: r.section_path,
    sectionId: r.section_id,
    version: r.version,
    date: r.doc_date,
    content: r.content,
    similarity: Number(r.similarity),
  }));
}
