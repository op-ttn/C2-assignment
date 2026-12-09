import { z } from 'zod';
import { neutralizeInjection } from '../../shared/injection.js';
import type { SearchHit } from '../../shared/types.js';
import { askJson } from '../llm.js';
import { ANSWER_PROMPT } from '../prompts.js';
import type { AgentDeps, AgentStateType } from '../state.js';

const answerSchema = z.object({
  can_answer: z.boolean().default(false),
  evidence: z.string().default(''),
  answer: z.string(),
  citations: z.array(z.string()).default([]),
});

export const chunkLabel = (index: number) => `C${index + 1}`;

/** Wraps each chunk in clear delimiters. Delimiter look-alikes inside the text are broken up. */
export function buildContext(chunks: SearchHit[]): string {
  return chunks
    .map((chunk, i) => {
      const label = chunkLabel(i);
      const body = neutralizeInjection(chunk.content).replace(/<<<|>>>/g, '< < <');
      return `<<<CHUNK ${label} | ${chunk.title} | ${chunk.section}>>>\n${body}\n<<<END ${label}>>>`;
    })
    .join('\n\n');
}

export function answerNode(deps: AgentDeps) {
  return async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
    const model = await deps.getModel();
    const result = await askJson(
      model,
      ANSWER_PROMPT,
      `Context:\n${buildContext(state.chunks)}\n\nQuestion: ${state.question}`,
      answerSchema,
    );
    return {
      // Unless the model says the context really answers the question, treat it as no answer.
      answer: result?.can_answer ? result.answer.trim() : '',
      evidence: result?.can_answer ? result.evidence.trim() : '',
      citedLabels: result?.can_answer ? result.citations : [],
      path: ['generate'],
    };
  };
}
