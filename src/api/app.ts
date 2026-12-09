import express, { type ErrorRequestHandler, type Express } from 'express';
import { runAgent } from '../agent/graph.js';
import { authMiddleware, type KeyVerifier } from '../auth/authMiddleware.js';
import { verifyApiKey } from '../auth/apiKeys.js';
import { mcpMethodNotAllowed, mcpPostHandler } from '../mcp/httpTransport.js';
import { getLogger } from '../shared/logger.js';
import { askRouter, type AskFn } from './routes/ask.js';

export interface AppDeps {
  verify?: KeyVerifier;
  ask?: AskFn;
}

export function createApp(deps: AppDeps = {}): Express {
  const verify = deps.verify ?? ((key) => verifyApiKey(key));
  const ask = deps.ask ?? ((auth, question) => runAgent(auth, question));

  const app = express();
  app.disable('x-powered-by');

  // Authentication runs before the body is parsed, so unauthenticated callers always get the same 401.
  const jsonBody = express.json({ limit: '20kb' });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  // Protected probe used by tests to prove the auth middleware works.
  app.get('/health/secure', authMiddleware('ask', 'rest', verify), (req, res) => {
    res.json({ status: 'ok', team: req.identity?.team });
  });

  app.use('/ask', authMiddleware('ask', 'rest', verify), jsonBody, askRouter(ask));

  const mcpAuth = authMiddleware('mcp', 'mcp', verify);
  app.post('/mcp', mcpAuth, jsonBody, mcpPostHandler);
  app.get('/mcp', mcpAuth, mcpMethodNotAllowed);
  app.delete('/mcp', mcpAuth, mcpMethodNotAllowed);

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    // Malformed JSON or oversized bodies are the client's fault; everything else is a generic 500.
    const status =
      typeof err?.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) {
      getLogger().error(
        { err: err instanceof Error ? err.message : String(err) },
        'Unhandled error',
      );
    }
    res.status(status).json({ error: status === 500 ? 'internal_error' : 'invalid_request' });
  };
  app.use(errorHandler);
  return app;
}
