import { END, START, StateGraph } from '@langchain/langgraph';
import { getConfig } from '../config/env.js';
import { getChatModel } from '../providers/index.js';
import { searchKnowledge } from '../services/knowledgeService.js';
import type { AuthContext, Citation } from '../shared/types.js';
import { answerNode } from './nodes/answer.js';
import { afterGrade, gradeNode } from './nodes/grade.js';
import { retrieveNode } from './nodes/retrieve.js';
import { rewriteNode } from './nodes/rewrite.js';
import { routeNode } from './nodes/route.js';
import { doneNode, idkNode, refuseNode } from './nodes/terminal.js';
import { afterVerify, verifyNode } from './nodes/verify.js';
import { AgentState, type AgentDeps, type AgentOutcome } from './state.js';

export function defaultDeps(): AgentDeps {
  const { minRelevance, borderlineRelevance } = getConfig().retrieval;
  return { search: searchKnowledge, getModel: getChatModel, minRelevance, borderlineRelevance };
}

/** See docs/graph.md for the diagram. */
export function buildGraph(deps: AgentDeps = defaultDeps()) {
  return new StateGraph(AgentState)
    .addNode('classify', routeNode(deps))
    .addNode('retrieve', retrieveNode(deps))
    .addNode('grade', gradeNode(deps))
    .addNode('rewrite', rewriteNode(deps))
    .addNode('generate', answerNode(deps))
    .addNode('verify', verifyNode())
    .addNode('refuse', refuseNode())
    .addNode('idk', idkNode())
    .addNode('done', doneNode())
    .addEdge(START, 'classify')
    .addConditionalEdges(
      'classify',
      (s) => (s.route === 'knowledge_question' ? 'retrieve' : 'refuse'),
      {
        retrieve: 'retrieve',
        refuse: 'refuse',
      },
    )
    .addEdge('retrieve', 'grade')
    .addConditionalEdges('grade', afterGrade, {
      generate: 'generate',
      rewrite: 'rewrite',
      idk: 'idk',
    })
    .addEdge('rewrite', 'retrieve')
    .addEdge('generate', 'verify')
    .addConditionalEdges('verify', afterVerify, { done: 'done', idk: 'idk' })
    .addEdge('done', END)
    .addEdge('refuse', END)
    .addEdge('idk', END)
    .compile();
}

export interface AgentResult {
  answer: string;
  citations: Citation[];
  grounded: boolean;
  outcome: AgentOutcome;
  path: string[];
}

export type CompiledAgent = ReturnType<typeof buildGraph>;

/** Runs the agent for one verified caller. The AuthContext goes in config, never in state. */
export async function runAgent(
  auth: AuthContext,
  question: string,
  graph: CompiledAgent = getGraph(),
): Promise<AgentResult> {
  const state = await graph.invoke({ question }, { configurable: { auth } });
  const outcome = state.outcome ?? 'idk';
  return {
    answer: state.answer,
    citations: state.citations,
    grounded: outcome === 'answered',
    outcome,
    path: state.path,
  };
}

let graph: CompiledAgent | undefined;
export function getGraph(): CompiledAgent {
  graph ??= buildGraph();
  return graph;
}
