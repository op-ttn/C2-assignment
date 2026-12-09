import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, RequestHandler, Response } from 'express';
import { getLogger } from '../shared/logger.js';
import { createMcpServer } from './tools.js';

/**
 * Stateless Streamable HTTP endpoint. Must be mounted AFTER the auth middleware, so req.identity is
 * always a verified identity. A fresh server (and transport) is built per request.
 */
export const mcpPostHandler: RequestHandler = async (req: Request, res: Response) => {
  const auth = req.identity;
  if (!auth) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  const server = createMcpServer(auth);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    getLogger().error(
      { err: err instanceof Error ? err.message : String(err) },
      'MCP request failed',
    );
    if (!res.headersSent) {
      res
        .status(500)
        .json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
    }
  }
};

export const mcpMethodNotAllowed: RequestHandler = (_req, res) => {
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. Use POST.' },
    id: null,
  });
};
