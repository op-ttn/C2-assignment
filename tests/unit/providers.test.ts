import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { loadProvider } from '../../src/providers/index.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://u:p@localhost:5433/db',
  OPENAI_API_KEY: 'test-openai',
  ANTHROPIC_API_KEY: 'test-anthropic',
});

describe('provider factory', () => {
  it('builds the Ollama adapter by default (chat and embeddings)', async () => {
    const provider = await loadProvider(config.llm.provider, config);
    expect(provider.getChatModel().constructor.name).toBe('ChatOllama');
    expect(provider.getEmbeddings().constructor.name).toBe('OllamaEmbeddings');
  });

  it('switches adapter by name', async () => {
    expect((await loadProvider('openai', config)).getChatModel().constructor.name).toBe(
      'ChatOpenAI',
    );
    expect((await loadProvider('claude', config)).getChatModel().constructor.name).toBe(
      'ChatAnthropic',
    );
  });

  it('chat-only Claude refuses to provide embeddings', async () => {
    const claude = await loadProvider('claude', config);
    expect(() => claude.getEmbeddings()).toThrow(/not supported/);
  });

  it('rejects an unknown provider', async () => {
    await expect(loadProvider('gemini', config)).rejects.toThrow(/Unknown provider/);
  });

  it('keeps provider SDK imports inside src/providers', () => {
    const grepForProviderImports = () => {
      try {
        return execFileSync(
          'grep',
          ['-rEl', '@langchain/(ollama|openai|anthropic)', 'src', '--exclude-dir=providers'],
          { encoding: 'utf8' },
        );
      } catch {
        return ''; // grep exits 1 when nothing matches, which is what we want
      }
    };
    expect(grepForProviderImports().trim()).toBe('');
  });
});
