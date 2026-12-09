import { getConfig } from '../config/env.js';
import { getEmbeddings } from '../providers/index.js';
import { ProviderError } from '../shared/errors.js';

const BATCH_SIZE = 16;
const MAX_ATTEMPTS = 3;

// nomic-embed-text was trained with task prefixes; they noticeably improve retrieval quality.
function prefixes(): { doc: string; query: string } {
  const { model } = getConfig().embedding;
  return model.startsWith('nomic-embed-text')
    ? { doc: 'search_document: ', query: 'search_query: ' }
    : { doc: '', query: '' };
}

function checkDimensions(vectors: number[][]): number[][] {
  const expected = getConfig().embedding.dimensions;
  for (const v of vectors) {
    if (v.length !== expected) {
      throw new ProviderError(
        `Embedding model returned ${v.length} dimensions but EMBEDDING_DIMENSIONS is ${expected}.`,
      );
    }
  }
  return vectors;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastError;
}

export async function embedDocuments(texts: string[]): Promise<number[][]> {
  const embeddings = await getEmbeddings();
  const { doc } = prefixes();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE).map((t) => doc + t);
    out.push(...(await withRetry(() => embeddings.embedDocuments(batch))));
  }
  return checkDimensions(out);
}

export async function embedQuery(text: string): Promise<number[]> {
  const embeddings = await getEmbeddings();
  const { query } = prefixes();
  const vector = await withRetry(() => embeddings.embedQuery(query + text));
  return checkDimensions([vector])[0]!;
}
