export const TEAMS = ['hr', 'finance', 'general'] as const;
export type Team = (typeof TEAMS)[number];

/** Document-level visibility label stored on documents and chunks. */
export const DOC_TEAMS = ['hr', 'finance', 'all'] as const;
export type DocTeam = (typeof DOC_TEAMS)[number];

/** Identity of the caller. Built only from a verified API key, never from user input. */
export interface AuthContext {
  team: Team;
  keyPrefix: string;
}

export type Channel = 'rest' | 'mcp';
export type AuditTool =
  'ask' | 'search_knowledge' | 'get_document_section' | 'list_sources' | 'mcp';
export type AuditOutcome = 'ok' | 'no_results' | 'refused' | 'unauthorized' | 'error';

export interface SearchHit {
  chunkId: number;
  docId: string;
  title: string;
  /** Human readable path, e.g. "5. Remote and Hybrid Working > 5.3 Working from Another Location". */
  section: string;
  sectionId: string;
  version: string;
  date: string;
  /** Cross-encoder relevance in 0..1. */
  score: number;
  content: string;
}

export interface SectionResult {
  docId: string;
  title: string;
  section: string;
  sectionId: string;
  version: string;
  date: string;
  content: string;
}

export interface SourceInfo {
  docId: string;
  title: string;
  team: DocTeam;
  version: string;
  date: string;
}

export interface Citation {
  doc_id: string;
  title: string;
  section: string;
  /** Slug usable with the get_document_section tool. */
  section_id: string;
  version: string;
}
