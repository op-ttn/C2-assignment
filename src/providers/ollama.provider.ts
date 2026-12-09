import { ChatOllama, OllamaEmbeddings } from '@langchain/ollama';
import type { AppConfig } from '../config/env.js';
import type { LlmProvider } from './types.js';

export function createOllamaProvider(config: AppConfig): LlmProvider {
  return {
    getChatModel: () =>
      new ChatOllama({
        baseUrl: config.ollamaBaseUrl,
        model: config.llm.model,
        temperature: 0,
        // Every agent prompt asks for JSON; Ollama's JSON mode makes small models far more reliable.
        format: 'json',
        numCtx: 4096,
      }),
    getEmbeddings: () =>
      new OllamaEmbeddings({
        baseUrl: config.ollamaBaseUrl,
        model: config.embedding.model,
      }),
  };
}
