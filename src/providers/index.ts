import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Embeddings } from '@langchain/core/embeddings';
import { getConfig, type AppConfig } from '../config/env.js';
import { ProviderError } from '../shared/errors.js';
import type { LlmProvider, ProviderName } from './types.js';

/**
 * Loads one adapter. Dynamic import() keeps unused provider SDKs from being loaded at all.
 * Exported for tests (they pass their own config).
 */
export async function loadProvider(name: string, config: AppConfig): Promise<LlmProvider> {
  switch (name as ProviderName) {
    case 'ollama':
      return (await import('./ollama.provider.js')).createOllamaProvider(config);
    case 'openai':
      return (await import('./openai.provider.js')).createOpenAiProvider(config);
    case 'claude':
      return (await import('./claude.provider.js')).createClaudeProvider(config);
    default:
      throw new ProviderError(`Unknown provider "${name}". Use ollama, openai or claude.`);
  }
}

let chatModel: BaseChatModel | undefined;
let embeddings: Embeddings | undefined;

/** Chat model chosen by LLM_PROVIDER (default ollama). */
export async function getChatModel(): Promise<BaseChatModel> {
  if (!chatModel) {
    const config = getConfig();
    chatModel = (await loadProvider(config.llm.provider, config)).getChatModel();
  }
  return chatModel;
}

/** Embedding model chosen by EMBEDDING_PROVIDER (default ollama). */
export async function getEmbeddings(): Promise<Embeddings> {
  if (!embeddings) {
    const config = getConfig();
    embeddings = (await loadProvider(config.embedding.provider, config)).getEmbeddings();
  }
  return embeddings;
}

/** Test helper: forget cached model instances. */
export function resetProvidersForTests(): void {
  chatModel = undefined;
  embeddings = undefined;
}
