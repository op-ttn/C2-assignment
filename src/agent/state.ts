import { Annotation } from '@langchain/langgraph';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { AuthContext, Citation, SearchHit } from '../shared/types.js';

export type Route = 'knowledge_question' | 'chitchat' | 'out_of_scope';
export type AgentOutcome = 'answered' | 'refused' | 'idk';

const last = <T>() => ({ reducer: (_: T, next: T) => next });

/**
 * Graph state. The caller's identity (AuthContext) is deliberately NOT here: it travels in the
 * run config, so no prompt, node output or LLM response can read or change it.
 */
export const AgentState = Annotation.Root({
  question: Annotation<string>(),
  rewrittenQuery: Annotation<string | undefined>(last<string | undefined>()),
  attempts: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  route: Annotation<Route | undefined>(last<Route | undefined>()),
  chunks: Annotation<SearchHit[]>({ reducer: (_, next) => next, default: () => [] }),
  relevant: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  answer: Annotation<string>({ reducer: (_, next) => next, default: () => '' }),
  evidence: Annotation<string>({ reducer: (_, next) => next, default: () => '' }),
  citedLabels: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  citations: Annotation<Citation[]>({ reducer: (_, next) => next, default: () => [] }),
  outcome: Annotation<AgentOutcome | undefined>(last<AgentOutcome | undefined>()),
  /** Names of nodes visited, for debugging and the demo. */
  path: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
});

export type AgentStateType = typeof AgentState.State;

export interface AgentDeps {
  search: (auth: AuthContext, query: string) => Promise<SearchHit[]>;
  getModel: () => Promise<BaseChatModel>;
  minRelevance: number;
  borderlineRelevance: number;
}
