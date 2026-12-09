import { getConfig } from '../config/env.js';
import type { DocTeam, SearchHit } from '../shared/types.js';
import { embeddingInput } from '../ingestion/chunker.js';
import { getReranker } from './reranker.js';
import { vectorSearch } from './vectorSearch.js';

/**
 * Wide vector search (top 20) -> cross-encoder rerank -> keep top 5.
 * Scores are returned unthresholded; the caller decides what "relevant enough" means.
 */
export async function retrieveRanked(query: string, allowedTeams: DocTeam[]): Promise<SearchHit[]> {
  const { rerankTopN } = getConfig().retrieval;
  const candidates = await vectorSearch(query, allowedTeams);
  if (candidates.length === 0) return [];

  const scores = await getReranker().score(
    query,
    candidates.map((c) => embeddingInput(c.title, { sectionPath: c.section, content: c.content })),
  );
  return candidates
    .map((c, i) => ({
      chunkId: c.chunkId,
      docId: c.docId,
      title: c.title,
      section: c.section,
      sectionId: c.sectionId,
      version: c.version,
      date: c.date,
      score: scores[i] ?? 0,
      content: c.content,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, rerankTopN);
}
