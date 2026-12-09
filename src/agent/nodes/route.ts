import { z } from 'zod';
import { askJson } from '../llm.js';
import { ROUTE_PROMPT } from '../prompts.js';
import type { AgentDeps, AgentStateType, Route } from '../state.js';

const routeSchema = z.object({ route: z.enum(['knowledge_question', 'chitchat', 'out_of_scope']) });

/**
 * Classifies the question. On unparseable output we default to knowledge_question, which is safe:
 * retrieval is access-controlled anyway.
 */
export function routeNode(deps: AgentDeps) {
  return async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    const model = await deps.getModel();
    const result = await askJson(model, ROUTE_PROMPT, state.question, routeSchema);
    const route: Route = result?.route ?? 'knowledge_question';
    return { route, path: ['classify'] };
  };
}
