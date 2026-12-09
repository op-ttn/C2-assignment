import { ChatAnthropic } from '@langchain/anthropic';
import type { AppConfig } from '../config/env.js';
import { ProviderError } from '../shared/errors.js';
import type { LlmProvider } from './types.js';

export function createClaudeProvider(config: AppConfig): LlmProvider {
  return {
    getChatModel: () =>
      new ChatAnthropic({
        model: config.llm.model,
        temperature: 0,
        apiKey: config.anthropicApiKey,
      }),
    getEmbeddings: () => {
      throw new ProviderError(
        'Embeddings are not supported by the Claude provider. Use EMBEDDING_PROVIDER=ollama or openai.',
      );
    },
  };
}
