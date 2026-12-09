import { z } from 'zod';
import { askJson } from '../llm.js';
import { REWRITE_PROMPT } from '../prompts.js';
import type { AgentDeps, AgentStateType } from '../state.js';

const rewriteSchema = z.object({ query: z.string().min(1).max(300) });

export function rewriteNode(deps: AgentDeps) {
  return async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    const model = await deps.getModel();
    const result = await askJson(model, REWRITE_PROMPT, state.question, rewriteSchema);
    return {
      rewrittenQuery: result?.query ?? state.question,
      attempts: state.attempts + 1,
      path: ['rewrite'],
    };
  };
}
