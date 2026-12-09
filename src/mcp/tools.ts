import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { withAudit } from '../audit/auditLogger.js';
import { getDocumentSection, listSources, searchKnowledge } from '../services/knowledgeService.js';
import { MAX_QUESTION_LENGTH, NOT_FOUND_MESSAGE } from '../shared/constants.js';
import { neutralizeInjection } from '../shared/injection.js';
import type { AuthContext } from '../shared/types.js';

const text = (value: string): CallToolResult => ({ content: [{ type: 'text', text: value }] });
const json = (value: unknown): CallToolResult => text(JSON.stringify(value, null, 2));

// No schema has a "team" field: identity comes only from the authenticated request.
export const searchInput = { query: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) };
export const sectionInput = {
  doc_id: z.string().trim().min(1).max(200),
  section_id: z.string().trim().min(1).max(200),
};

export async function searchKnowledgeTool(
  auth: AuthContext,
  args: { query: string },
): Promise<CallToolResult> {
  const hits = await withAudit(
    { channel: 'mcp', tool: 'search_knowledge', auth, query: args.query },
    () => searchKnowledge(auth, args.query),
    (r) => ({ outcome: r.length ? 'ok' : 'no_results', resultCount: r.length }),
  );
  if (hits.length === 0) return text(NOT_FOUND_MESSAGE);
  return json(
    hits.map((h) => ({
      doc_id: h.docId,
      title: h.title,
      section: h.section,
      section_id: h.sectionId,
      version: h.version,
      date: h.date,
      score: Number(h.score.toFixed(3)),
      // Document text is untrusted: instruction-like lines are neutralised before reaching a client LLM.
      content: neutralizeInjection(h.content),
    })),
  );
}

export async function getDocumentSectionTool(
  auth: AuthContext,
  args: { doc_id: string; section_id: string },
): Promise<CallToolResult> {
  const section = await withAudit(
    {
      channel: 'mcp',
      tool: 'get_document_section',
      auth,
      query: `${args.doc_id}#${args.section_id}`,
    },
    () => getDocumentSection(auth, args.doc_id, args.section_id),
    (r) => ({ outcome: r ? 'ok' : 'no_results', resultCount: r ? 1 : 0 }),
  );
  // Missing and not-allowed are the same null, so they get the same response.
  if (!section) return text(NOT_FOUND_MESSAGE);
  return json({
    doc_id: section.docId,
    title: section.title,
    section: section.section,
    section_id: section.sectionId,
    version: section.version,
    date: section.date,
    content: neutralizeInjection(section.content),
  });
}

export async function listSourcesTool(auth: AuthContext): Promise<CallToolResult> {
  const sources = await withAudit(
    { channel: 'mcp', tool: 'list_sources', auth },
    () => listSources(auth),
    (r) => ({ outcome: r.length ? 'ok' : 'no_results', resultCount: r.length }),
  );
  return json(
    sources.map((s) => ({
      doc_id: s.docId,
      title: s.title,
      team: s.team,
      version: s.version,
      date: s.date,
    })),
  );
}

/** One server instance per authenticated request; tools are bound to that caller's identity. */
export function createMcpServer(auth: AuthContext): McpServer {
  const server = new McpServer({ name: 'secure-knowledge-assistant', version: '1.0.0' });

  server.registerTool(
    'search_knowledge',
    {
      title: 'Search company knowledge',
      description:
        'Semantic search over the company documents you are allowed to see. Returns the most relevant sections with document title, section and version so answers can be cited.',
      inputSchema: searchInput,
    },
    (args) => searchKnowledgeTool(auth, args),
  );
  server.registerTool(
    'get_document_section',
    {
      title: 'Get a document section',
      description:
        'Fetch the full text of one section by doc_id and section_id (as returned by search_knowledge or list_sources).',
      inputSchema: sectionInput,
    },
    (args) => getDocumentSectionTool(auth, args),
  );
  server.registerTool(
    'list_sources',
    {
      title: 'List available documents',
      description: 'List the latest version of every document you are allowed to see.',
      inputSchema: {},
    },
    () => listSourcesTool(auth),
  );
  return server;
}
