// MCP over stdio, for Claude Desktop. The key comes from KNOWLEDGE_API_KEY and is verified once at
// startup; the same tool code as the HTTP endpoint is reused.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { verifyApiKey } from '../auth/apiKeys.js';
import { closePool } from '../db/pool.js';
import { createMcpServer } from './tools.js';

async function main(): Promise<void> {
  const auth = await verifyApiKey(process.env.KNOWLEDGE_API_KEY);
  if (!auth) {
    // stderr only: stdout belongs to the MCP protocol.
    console.error('KNOWLEDGE_API_KEY is missing, invalid or revoked.');
    await closePool();
    process.exit(1);
  }
  const server = createMcpServer(auth);
  await server.connect(new StdioServerTransport());
  console.error(`Knowledge MCP server ready (team: ${auth.team}).`);
}

main().catch((err) => {
  console.error('Failed to start MCP stdio server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
