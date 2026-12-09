import { describe, expect, it } from 'vitest';
import { embeddingModelId, loadConfig } from '../../src/config/env.js';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5433/db' };

describe('loadConfig', () => {
  it('defaults to Ollama for chat and embeddings and needs no API keys', () => {
    const config = loadConfig(base);
    expect(config.llm).toEqual({ provider: 'ollama', model: 'llama3.1:8b' });
    expect(config.embedding).toEqual({
      provider: 'ollama',
      model: 'nomic-embed-text',
      dimensions: 768,
    });
    expect(embeddingModelId(config)).toBe('ollama:nomic-embed-text');
    expect(config.port).toBe(3000);
  });

  it('treats blank values (as in .env.example) as unset', () => {
    const config = loadConfig({ ...base, LLM_MODEL: '', OPENAI_API_KEY: '', PORT: '' });
    expect(config.llm.model).toBe('llama3.1:8b');
    expect(config.port).toBe(3000);
  });

  it('refuses to start without DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('requires OPENAI_API_KEY when LLM_PROVIDER=openai', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
    expect(loadConfig({ ...base, LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'x' }).llm.provider).toBe(
      'openai',
    );
  });

  it('requires ANTHROPIC_API_KEY when LLM_PROVIDER=claude', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'claude' })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('explains that Claude cannot be the embedding provider', () => {
    expect(() =>
      loadConfig({
        ...base,
        LLM_PROVIDER: 'claude',
        ANTHROPIC_API_KEY: 'x',
        EMBEDDING_PROVIDER: 'claude',
      }),
    ).toThrow(/no embeddings API/);
  });

  it('allows Claude chat with Ollama embeddings', () => {
    const config = loadConfig({ ...base, LLM_PROVIDER: 'claude', ANTHROPIC_API_KEY: 'x' });
    expect(config.llm.provider).toBe('claude');
    expect(config.embedding.provider).toBe('ollama');
  });

  it('rejects an unknown provider and a non-768 vector size', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'gemini' })).toThrow(/Invalid configuration/);
    expect(() => loadConfig({ ...base, EMBEDDING_DIMENSIONS: '1536' })).toThrow(/768/);
  });
});
