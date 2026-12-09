import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from '../src/db/pool.js';
import { ingestAll } from '../src/ingestion/ingest.js';
import { runMigrations } from './migrate.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const levelIdx = args.indexOf('--level');
  const level = levelIdx !== -1 ? Number(args[levelIdx + 1]) : undefined;
  if (level !== undefined && level !== 2 && level !== 3) throw new Error('--level must be 2 or 3');

  const pool = getPool();
  await runMigrations(pool);
  const summary = await ingestAll({ force: args.includes('--force'), maxHeadingLevel: level });

  console.log(
    `Documents: ${summary.documents} (ingested ${summary.ingested}, unchanged ${summary.skipped}). ` +
      `New chunks: ${summary.chunks}.`,
  );
  for (const f of summary.flaggedChunks) {
    console.log(`  FLAGGED possible prompt injection: ${f.docId} / ${f.sectionId}`);
  }

  const perTeam = await pool.query(
    'SELECT team, count(*)::int AS chunks FROM chunks WHERE is_latest GROUP BY team ORDER BY team',
  );
  console.log(
    'Latest chunks per team:',
    perTeam.rows.map((r) => `${r.team}=${r.chunks}`).join(', '),
  );
  const perDoc = await pool.query(
    `SELECT d.doc_id, d.version, d.is_latest, count(c.id)::int AS chunks
       FROM documents d LEFT JOIN chunks c USING (doc_id, version)
      GROUP BY d.doc_id, d.version, d.is_latest ORDER BY d.doc_id, d.version`,
  );
  for (const r of perDoc.rows) {
    console.log(`  ${r.doc_id} v${r.version} latest=${r.is_latest} chunks=${r.chunks}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error('Ingest failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
