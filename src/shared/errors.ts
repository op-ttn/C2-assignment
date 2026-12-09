export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export class EmbeddingMismatchError extends Error {
  constructor(configured: string, stored: string) {
    super(
      `Stored embeddings were created with "${stored}" but the configured model is "${configured}". ` +
        'Run "npm run ingest -- --force" to re-embed all documents.',
    );
    this.name = 'EmbeddingMismatchError';
  }
}

export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}
