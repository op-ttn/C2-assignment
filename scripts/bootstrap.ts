// Container start-up: migrate, create API keys on first run, ingest, then the server is started.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig, type AppConfig } from '../src/config/env.js';
import { closePool, getPool } from '../src/db/pool.js';
import { ingestAll } from '../src/ingestion/ingest.js';
import { runMigrations } from './migrate.js';
import { seedKeys } from './seed-keys.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** With Ollama (in Docker or on the host) the models may still be downloading on first start. */
async function waitForOllamaModels(config: AppConfig, timeoutMs = 30 * 60_000): Promise<void> {
  const wanted = new Set<string>();
  if (config.llm.provider === 'ollama') wanted.add(config.llm.model);
  if (config.embedding.provider === 'ollama') wanted.add(config.embedding.model);
  if (wanted.size === 0) return;

  const deadline = Date.now() + timeoutMs;
  let lastNote = 0;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${config.ollamaBaseUrl}/api/tags`, {
        signal: AbortSignal.timeout(5000),
      });
      const body = (await res.json()) as { models?: { name: string }[] };
      const have = new Set(
        (body.models ?? []).flatMap((m) => [m.name, m.name.replace(/:latest$/, '')]),
      );
      const missing = [...wanted].filter((m) => !have.has(m));
      if (missing.length === 0) return;
      if (Date.now() - lastNote > 30_000) {
        console.log(`Waiting for Ollama models: ${missing.join(', ')} ...`);
        lastNote = Date.now();
      }
    } catch {
      if (Date.now() - lastNote > 30_000) {
        console.log(`Waiting for Ollama at ${config.ollamaBaseUrl} ...`);
        lastNote = Date.now();
      }
    }
    await sleep(5000);
  }
  throw new Error('Timed out waiting for Ollama models. Check the ollama-init logs.');
}

async function main(): Promise<void> {
  const config = getConfig();
  const pool = getPool();
  await runMigrations(pool);

  const keysFile = process.env.KEYS_FILE ?? '.keys.local';
  const seeded = await seedKeys(pool, { keysFile });
  if (seeded.created) {
    console.log(
      `First start: API keys created (also saved to ${keysFile}). They are shown only this once:`,
    );
    for (const [name, value] of Object.entries(seeded.keys)) console.log(`  ${name}=${value}`);
  } else {
    console.log('API keys already exist; not printing them again.');
  }

  await waitForOllamaModels(config);
  const summary = await ingestAll();
  console.log(
    `Ingest: ${summary.ingested} ingested, ${summary.skipped} unchanged, ${summary.chunks} new chunks.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error('Bootstrap failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
