import { allowedDocTeams } from '../auth/teams.js';
import { getConfig } from '../config/env.js';
import { getPool } from '../db/pool.js';
import { retrieveRanked } from '../retrieval/retrieve.js';
import type {
  AuthContext,
  DocTeam,
  SearchHit,
  SectionResult,
  SourceInfo,
} from '../shared/types.js';

/**
 * The only place that reads knowledge on behalf of a caller. REST, MCP and the agent all come
 * through here, and every function filters by the team of the verified AuthContext.
 */

/** Vector search -> rerank -> relevance threshold. An empty array means "nothing relevant". */
export async function searchKnowledge(auth: AuthContext, query: string): Promise<SearchHit[]> {
  const text = query.trim();
  if (!text) return [];
  const hits = await retrieveRanked(text, allowedDocTeams(auth.team));
  const { minRelevance } = getConfig().retrieval;
  const best = hits[0];
  if (!best || best.score < minRelevance) return [];
  return hits.filter((h) => h.score >= minRelevance);
}

/**
 * One query for both "does not exist" and "not allowed to see": the caller gets null either way,
 * through the same code path and with the same cost.
 */
export async function getDocumentSection(
  auth: AuthContext,
  docId: string,
  sectionId: string,
): Promise<SectionResult | null> {
  const { rows } = await getPool().query(
    `SELECT c.doc_id, d.title, c.section_path, c.section_id, c.version,
            to_char(c.doc_date, 'YYYY-MM-DD') AS doc_date, c.content
       FROM chunks c
       JOIN documents d ON d.doc_id = c.doc_id AND d.version = c.version
      WHERE c.doc_id = $1 AND c.section_id = $2 AND c.team = ANY($3) AND c.is_latest`,
    [docId, sectionId, allowedDocTeams(auth.team)],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    docId: r.doc_id,
    title: r.title,
    section: r.section_path,
    sectionId: r.section_id,
    version: r.version,
    date: r.doc_date,
    content: r.content,
  };
}

/** Latest version of every document the caller may see. */
export async function listSources(auth: AuthContext): Promise<SourceInfo[]> {
  const { rows } = await getPool().query(
    `SELECT doc_id, title, team, version, to_char(doc_date, 'YYYY-MM-DD') AS doc_date
       FROM documents
      WHERE team = ANY($1) AND is_latest
      ORDER BY team, title`,
    [allowedDocTeams(auth.team)],
  );
  return rows.map((r) => ({
    docId: r.doc_id,
    title: r.title,
    team: r.team as DocTeam,
    version: r.version,
    date: r.doc_date,
  }));
}
