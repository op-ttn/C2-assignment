import { ChatOpenAI, OpenAIEmbeddings } from '@langchain/openai';
import type { AppConfig } from '../config/env.js';
import type { LlmProvider } from './types.js';

export function createOpenAiProvider(config: AppConfig): LlmProvider {
  return {
    getChatModel: () =>
      new ChatOpenAI({
        model: config.llm.model,
        temperature: 0,
        apiKey: config.openaiApiKey,
        modelKwargs: { response_format: { type: 'json_object' } },
      }),
    getEmbeddings: () =>
      new OpenAIEmbeddings({
        model: config.embedding.model,
        // text-embedding-3-* can return 768 dimensions so the pgvector column never changes.
        dimensions: config.embedding.dimensions,
        apiKey: config.openaiApiKey,
      }),
  };
}
