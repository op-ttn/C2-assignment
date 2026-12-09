import type { Citation } from '../../shared/types.js';
import { chunkLabel } from './answer.js';
import type { AgentStateType } from '../state.js';

const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** True when most words of the quoted evidence really occur in the chunk it is attributed to. */
export function evidenceSupported(
  evidence: string,
  chunkContent: string,
  threshold = 0.8,
): boolean {
  const quoted = words(evidence);
  if (quoted.length === 0) return false;
  const available = new Set(words(chunkContent));
  const found = quoted.filter((w) => available.has(w)).length;
  return found / quoted.length >= threshold;
}

/**
 * Citation guard. The LLM only names chunk labels; we map them to chunks retrieved in THIS run and
 * build the citation objects from database fields, never from model text.
 */
export function verifyNode() {
  return (state: AgentStateType): Partial<AgentStateType> => {
    const byLabel = new Map(state.chunks.map((chunk, i) => [chunkLabel(i), chunk]));
    const seen = new Set<string>();
    const citations: Citation[] = [];
    for (const label of state.citedLabels) {
      const chunk = byLabel.get(label.trim().toUpperCase());
      if (!chunk) continue;
      // The quoted evidence must really come from the chunk that is being cited.
      if (!evidenceSupported(state.evidence, chunk.content)) continue;
      const key = `${chunk.docId}|${chunk.sectionId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({
        doc_id: chunk.docId,
        title: chunk.title,
        section: chunk.section,
        section_id: chunk.sectionId,
        version: chunk.version,
      });
    }
    return { citations, path: ['verify'] };
  };
}

export function afterVerify(state: AgentStateType): 'done' | 'idk' {
  return state.answer.length > 0 && state.citations.length > 0 ? 'done' : 'idk';
}
