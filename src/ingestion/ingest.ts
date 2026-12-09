import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { embeddingModelId, getConfig } from '../config/env.js';
import { getPool, toVectorLiteral } from '../db/pool.js';
import { EmbeddingMismatchError } from '../shared/errors.js';
import { looksLikeInjection } from '../shared/injection.js';
import { getLogger } from '../shared/logger.js';
import { chunkMarkdown, embeddingInput } from './chunker.js';
import { embedDocuments } from './embedder.js';
import { compareVersions, parseDocFile, type ParsedDoc } from './parseDoc.js';

export interface IngestOptions {
  /** Re-embed everything, even unchanged documents or documents embedded with another model. */
  force?: boolean;
  docsDir?: string;
  maxHeadingLevel?: 2 | 3;
  pool?: pg.Pool;
}

export interface IngestSummary {
  documents: number;
  ingested: number;
  skipped: number;
  chunks: number;
  flaggedChunks: { docId: string; sectionId: string }[];
}

export function listDocFiles(docsDir: string): string[] {
  return readdirSync(docsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => path.join(docsDir, f));
}

async function storedModels(pool: pg.Pool, docId: string, version: string): Promise<string[]> {
  const { rows } = await pool.query<{ embedding_model: string }>(
    'SELECT DISTINCT embedding_model FROM chunks WHERE doc_id = $1 AND version = $2',
    [docId, version],
  );
  return rows.map((r) => r.embedding_model);
}

/** Only the highest version of each doc_id is "latest"; older versions stay in the DB, flagged false. */
async function refreshLatestFlags(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ doc_id: string; version: string }>(
    'SELECT doc_id, version FROM documents',
  );
  const latest = new Map<string, string>();
  for (const { doc_id, version } of rows) {
    const current = latest.get(doc_id);
    if (current === undefined || compareVersions(version, current) > 0) latest.set(doc_id, version);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [docId, version] of latest) {
      await client.query('UPDATE documents SET is_latest = (version = $2) WHERE doc_id = $1', [
        docId,
        version,
      ]);
      await client.query('UPDATE chunks SET is_latest = (version = $2) WHERE doc_id = $1', [
        docId,
        version,
      ]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function ingestAll(opts: IngestOptions = {}): Promise<IngestSummary> {
  const config = getConfig();
  const pool = opts.pool ?? getPool();
  const log = getLogger();
  const docsDir = opts.docsDir ?? path.resolve('data/docs');
  const level = opts.maxHeadingLevel ?? config.chunkMaxHeadingLevel;
  const modelId = embeddingModelId(config);

  const files = listDocFiles(docsDir);
  const summary: IngestSummary = {
    documents: files.length,
    ingested: 0,
    skipped: 0,
    chunks: 0,
    flaggedChunks: [],
  };

  for (const file of files) {
    const doc: ParsedDoc = parseDocFile(file);
    const { meta } = doc;
    // The hash covers the chunking setting so changing it re-ingests.
    const contentHash = createHash('sha256').update(`${doc.fileHash}|level=${level}`).digest('hex');

    const existing = await pool.query<{ content_hash: string }>(
      'SELECT content_hash FROM documents WHERE doc_id = $1 AND version = $2',
      [meta.doc_id, meta.version],
    );
    const models = existing.rows.length ? await storedModels(pool, meta.doc_id, meta.version) : [];
    const foreign = models.find((m) => m !== modelId);
    if (foreign && !opts.force) throw new EmbeddingMismatchError(modelId, foreign);

    if (existing.rows[0]?.content_hash === contentHash && !opts.force) {
      summary.skipped++;
      continue;
    }

    const chunks = chunkMarkdown(doc.body, level);
    const vectors = await embedDocuments(chunks.map((c) => embeddingInput(meta.title, c)));

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Cascades to the document's chunks.
      await client.query('DELETE FROM documents WHERE doc_id = $1 AND version = $2', [
        meta.doc_id,
        meta.version,
      ]);
      await client.query(
        `INSERT INTO documents (doc_id, version, title, team, doc_date, status, is_latest, source_path, content_hash)
         VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7, $8)`,
        [
          meta.doc_id,
          meta.version,
          meta.title,
          meta.team,
          meta.date,
          meta.status,
          path.relative(process.cwd(), doc.sourcePath),
          contentHash,
        ],
      );
      for (const [i, chunk] of chunks.entries()) {
        const flagged = looksLikeInjection(chunk.content);
        if (flagged) {
          summary.flaggedChunks.push({ docId: meta.doc_id, sectionId: chunk.sectionId });
          log.warn(
            { docId: meta.doc_id, sectionId: chunk.sectionId },
            'Possible prompt injection found in document chunk (flagged, not removed)',
          );
        }
        await client.query(
          `INSERT INTO chunks (doc_id, version, section_id, section_title, section_path, heading_level, ordinal,
                               content, team, doc_date, is_latest, flagged, embedding_model, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE, $11, $12, $13::vector)`,
          [
            meta.doc_id,
            meta.version,
            chunk.sectionId,
            chunk.sectionTitle,
            chunk.sectionPath,
            chunk.headingLevel,
            chunk.ordinal,
            chunk.content,
            meta.team,
            meta.date,
            flagged,
            modelId,
            toVectorLiteral(vectors[i]!),
          ],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    summary.ingested++;
    summary.chunks += chunks.length;
  }

  await refreshLatestFlags(pool);
  return summary;
}
