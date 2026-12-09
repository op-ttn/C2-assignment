import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { writeAudit } from '../audit/auditLogger.js';
import { UNAUTHORIZED_BODY } from '../shared/constants.js';
import type { AuditTool, AuthContext } from '../shared/types.js';
import { verifyApiKey } from './apiKeys.js';

declare module 'express-serve-static-core' {
  interface Request {
    identity?: AuthContext;
  }
}

/** Accepts "Authorization: Bearer <key>" or "x-api-key: <key>". */
export function extractApiKey(req: Pick<Request, 'headers'>): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    if (match?.[1]) return match[1];
  }
  const alt = req.headers['x-api-key'];
  return typeof alt === 'string' && alt.trim() ? alt.trim() : undefined;
}

export type KeyVerifier = (key: string | undefined) => Promise<AuthContext | null>;

/**
 * Authenticates the request before anything else runs. Every failure returns the identical
 * 401 body and is audited with a null team.
 */
export function authMiddleware(
  tool: AuditTool,
  channel: 'rest' | 'mcp' = 'rest',
  verify: KeyVerifier = verifyApiKey,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const started = performance.now();
    try {
      const auth = await verify(extractApiKey(req));
      if (!auth) {
        await writeAudit({
          channel,
          tool,
          auth: null,
          outcome: 'unauthorized',
          latencyMs: performance.now() - started,
        });
        res.status(401).json(UNAUTHORIZED_BODY);
        return;
      }
      req.identity = auth;
      next();
    } catch (err) {
      next(err);
    }
  };
}
