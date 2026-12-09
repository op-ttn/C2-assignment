import { createApp } from './api/app.js';
import { getConfig } from './config/env.js';
import { closePool, getPool } from './db/pool.js';
import { getReranker, CrossEncoderReranker } from './retrieval/reranker.js';
import { assertEmbeddingModelMatches } from './retrieval/vectorSearch.js';
import { getLogger } from './shared/logger.js';

async function main(): Promise<void> {
  const config = getConfig(); // fails fast on bad configuration
  const log = getLogger();

  await getPool().query('SELECT 1');
  await assertEmbeddingModelMatches(); // refuse to start with incompatible stored vectors

  // Load the reranker once at startup so the first request is not slow.
  const reranker = getReranker();
  if (reranker instanceof CrossEncoderReranker) await reranker.load();

  const server = createApp().listen(config.port, () => {
    log.info({ port: config.port }, 'Knowledge assistant listening (POST /ask, POST /mcp)');
  });

  const shutdown = () => {
    server.close(() => void closePool().then(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Startup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
