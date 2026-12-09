import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Embeddings } from '@langchain/core/embeddings';

/** The only surface the rest of the app uses to reach an LLM or an embedding model. */
export interface LlmProvider {
  /** Chat model with temperature 0. */
  getChatModel(): BaseChatModel;
  /** Embedding model producing EMBEDDING_DIMENSIONS-sized vectors. Chat-only providers throw. */
  getEmbeddings(): Embeddings;
}

export type ProviderName = 'ollama' | 'openai' | 'claude';
