import { z } from 'zod';
import { neutralizeInjection } from '../../shared/injection.js';
import { askJson } from '../llm.js';
import { GRADE_PROMPT } from '../prompts.js';
import type { AgentDeps, AgentStateType } from '../state.js';

const gradeSchema = z.object({ answers_question: z.boolean() });

/**
 * Deterministic first: no chunks means not relevant, a high rerank score means relevant.
 * Only borderline scores (between MIN_RELEVANCE and BORDERLINE_RELEVANCE) are sent to the LLM.
 */
export function gradeNode(deps: AgentDeps) {
  return async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    const top = state.chunks[0];
    if (!top || top.score < deps.minRelevance) return { relevant: false, path: ['grade'] };
    if (top.score >= deps.borderlineRelevance) return { relevant: true, path: ['grade'] };

    const model = await deps.getModel();
    const passage = `${top.title} > ${top.section}\n${neutralizeInjection(top.content)}`;
    const verdict = await askJson(
      model,
      GRADE_PROMPT,
      `Question: ${state.question}\n\nPassage:\n${passage}`,
      gradeSchema,
    );
    return { relevant: verdict?.answers_question ?? false, path: ['grade'] };
  };
}

export function afterGrade(state: AgentStateType): 'generate' | 'rewrite' | 'idk' {
  if (state.relevant) return 'generate';
  // The retry limit is enforced here in code, not in a prompt.
  return state.attempts < 1 ? 'rewrite' : 'idk';
}
