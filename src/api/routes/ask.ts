import { Router, type Request } from 'express';
import { z } from 'zod';
import { withAudit } from '../../audit/auditLogger.js';
import type { AgentResult } from '../../agent/graph.js';
import { MAX_QUESTION_LENGTH } from '../../shared/constants.js';
import type { AuditOutcome, AuthContext } from '../../shared/types.js';

const askBody = z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH) }).strict();

export type AskFn = (auth: AuthContext, question: string) => Promise<AgentResult>;

const outcomeOf = (r: AgentResult): AuditOutcome =>
  r.outcome === 'answered' ? 'ok' : r.outcome === 'refused' ? 'refused' : 'no_results';

/** Mounted at /ask after the auth middleware, so req.identity is always set. */
export function askRouter(ask: AskFn): Router {
  const router = Router();
  router.post('/', async (req: Request, res, next) => {
    const parsed = askBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    const auth = req.identity!;
    try {
      const result = await withAudit(
        { channel: 'rest', tool: 'ask', auth, query: parsed.data.question },
        () => ask(auth, parsed.data.question),
        (r) => ({ outcome: outcomeOf(r), resultCount: r.citations.length }),
      );
      res.json({ answer: result.answer, citations: result.citations, grounded: result.grounded });
    } catch (err) {
      next(err);
    }
  });
  return router;
}
