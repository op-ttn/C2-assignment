import { existsSync } from 'node:fs';
import { z } from 'zod';
import { ConfigError } from '../shared/errors.js';

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optionalString = z.preprocess(blankToUndefined, z.string().optional());

const schema = z.object({
  PORT: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(65535).default(3000)),
  LOG_LEVEL: z.preprocess(
    blankToUndefined,
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  LLM_PROVIDER: z.preprocess(
    blankToUndefined,
    z.enum(['ollama', 'openai', 'claude']).default('ollama'),
  ),
  LLM_MODEL: optionalString,
  EMBEDDING_PROVIDER: z.preprocess(
    blankToUndefined,
    z.enum(['ollama', 'openai', 'claude']).default('ollama'),
  ),
  EMBEDDING_MODEL: optionalString,
  EMBEDDING_DIMENSIONS: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().positive().default(768),
  ),

  OLLAMA_BASE_URL: z.preprocess(blankToUndefined, z.string().default('http://localhost:11434')),
  OPENAI_API_KEY: optionalString,
  ANTHROPIC_API_KEY: optionalString,

  VECTOR_TOP_K: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(20)),
  RERANK_TOP_N: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(5)),
  MIN_RELEVANCE: z.preprocess(blankToUndefined, z.coerce.number().min(0).max(1).default(0.5)),
  BORDERLINE_RELEVANCE: z.preprocess(
    blankToUndefined,
    z.coerce.number().min(0).max(1).default(0.8),
  ),
  CHUNK_MAX_HEADING_LEVEL: z.preprocess(
    blankToUndefined,
    z.coerce.number().int().min(2).max(3).default(3),
  ),
});

const DEFAULT_LLM_MODEL = {
  ollama: 'llama3.1:8b',
  openai: 'gpt-4o-mini',
  claude: 'claude-3-5-haiku-latest',
} as const;

const DEFAULT_EMBEDDING_MODEL = {
  ollama: 'nomic-embed-text',
  openai: 'text-embedding-3-small',
} as const;

export interface AppConfig {
  port: number;
  logLevel: string;
  databaseUrl: string;
  llm: { provider: 'ollama' | 'openai' | 'claude'; model: string };
  embedding: { provider: 'ollama' | 'openai'; model: string; dimensions: number };
  ollamaBaseUrl: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  retrieval: {
    vectorTopK: number;
    rerankTopN: number;
    minRelevance: number;
    borderlineRelevance: number;
  };
  chunkMaxHeadingLevel: 2 | 3;
}

/** Pure parser: validates an env-like object. Throws ConfigError with a readable message. */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigError(`Invalid configuration: ${details}`);
  }
  const e = parsed.data;

  if (e.EMBEDDING_PROVIDER === 'claude') {
    throw new ConfigError(
      'Invalid configuration: Anthropic/Claude has no embeddings API. ' +
        'Set EMBEDDING_PROVIDER to "ollama" or "openai" (LLM_PROVIDER can stay "claude").',
    );
  }
  if (e.LLM_PROVIDER === 'openai' && !e.OPENAI_API_KEY) {
    throw new ConfigError('Invalid configuration: LLM_PROVIDER=openai requires OPENAI_API_KEY.');
  }
  if (e.LLM_PROVIDER === 'claude' && !e.ANTHROPIC_API_KEY) {
    throw new ConfigError('Invalid configuration: LLM_PROVIDER=claude requires ANTHROPIC_API_KEY.');
  }
  if (e.EMBEDDING_PROVIDER === 'openai' && !e.OPENAI_API_KEY) {
    throw new ConfigError(
      'Invalid configuration: EMBEDDING_PROVIDER=openai requires OPENAI_API_KEY.',
    );
  }
  if (e.BORDERLINE_RELEVANCE < e.MIN_RELEVANCE) {
    throw new ConfigError('Invalid configuration: BORDERLINE_RELEVANCE must be >= MIN_RELEVANCE.');
  }
  // The pgvector column is vector(768); every provider must produce 768-dimension vectors.
  if (e.EMBEDDING_DIMENSIONS !== 768) {
    throw new ConfigError(
      'Invalid configuration: EMBEDDING_DIMENSIONS must be 768 (the database column is vector(768)).',
    );
  }

  const embeddingProvider = e.EMBEDDING_PROVIDER;
  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    llm: { provider: e.LLM_PROVIDER, model: e.LLM_MODEL ?? DEFAULT_LLM_MODEL[e.LLM_PROVIDER] },
    embedding: {
      provider: embeddingProvider,
      model: e.EMBEDDING_MODEL ?? DEFAULT_EMBEDDING_MODEL[embeddingProvider],
      dimensions: e.EMBEDDING_DIMENSIONS,
    },
    ollamaBaseUrl: e.OLLAMA_BASE_URL,
    openaiApiKey: e.OPENAI_API_KEY,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    retrieval: {
      vectorTopK: e.VECTOR_TOP_K,
      rerankTopN: e.RERANK_TOP_N,
      minRelevance: e.MIN_RELEVANCE,
      borderlineRelevance: e.BORDERLINE_RELEVANCE,
    },
    chunkMaxHeadingLevel: e.CHUNK_MAX_HEADING_LEVEL as 2 | 3,
  };
}

let cached: AppConfig | undefined;

/** Loads .env (if present) once and returns the validated process configuration. */
export function getConfig(): AppConfig {
  if (!cached) {
    if (existsSync('.env')) process.loadEnvFile('.env');
    cached = loadConfig(process.env);
  }
  return cached;
}

/** Test helper: forget the cached configuration. */
export function resetConfigForTests(): void {
  cached = undefined;
}

/** "provider:model", stored on every chunk so we can detect incompatible vectors. */
export function embeddingModelId(config: AppConfig): string {
  return `${config.embedding.provider}:${config.embedding.model}`;
}
