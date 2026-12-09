import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import type { AuthContext } from '../../shared/types.js';
import type { AgentDeps, AgentStateType } from '../state.js';

/** Identity comes from the run config, set by the server after API-key verification. */
export function authFromConfig(config: LangGraphRunnableConfig): AuthContext {
  const auth = config.configurable?.auth as AuthContext | undefined;
  if (!auth) throw new Error('Agent run is missing an AuthContext');
  return auth;
}

export function retrieveNode(deps: AgentDeps) {
  return async (
    state: AgentStateType,
    config: LangGraphRunnableConfig,
  ): Promise<Partial<AgentStateType>> => {
    const query = state.rewrittenQuery ?? state.question;
    const chunks = await deps.search(authFromConfig(config), query);
    return { chunks, path: ['retrieve'] };
  };
}
