import path from 'node:path';

export interface Reranker {
  /** Returns one relevance score in 0..1 per passage, in the same order as the input. */
  score(query: string, passages: string[]): Promise<number[]>;
}

export const RERANKER_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Local cross-encoder: reads (question, passage) together and scores how well it answers. */
export class CrossEncoderReranker implements Reranker {
  private loading:
    | Promise<{
        tokenizer: Awaited<ReturnType<typeof loadTokenizer>>;
        model: Awaited<ReturnType<typeof loadModel>>;
      }>
    | undefined;

  /** Load once, reuse for every request. Call at startup to avoid a slow first query. */
  load() {
    this.loading ??= (async () => {
      const { env } = await import('@huggingface/transformers');
      env.cacheDir = path.resolve(process.env.MODEL_CACHE_DIR ?? '.cache/transformers');
      const [tokenizer, model] = await Promise.all([loadTokenizer(), loadModel()]);
      return { tokenizer, model };
    })();
    return this.loading;
  }

  async score(query: string, passages: string[]): Promise<number[]> {
    if (passages.length === 0) return [];
    const { tokenizer, model } = await this.load();
    const inputs = tokenizer(new Array(passages.length).fill(query), {
      text_pair: passages,
      padding: true,
      truncation: true,
      max_length: 512,
    });
    const { logits } = await model(inputs);
    return Array.from(logits.data as Float32Array, (logit) => sigmoid(logit));
  }
}

async function loadTokenizer() {
  const { AutoTokenizer } = await import('@huggingface/transformers');
  return AutoTokenizer.from_pretrained(RERANKER_MODEL);
}

async function loadModel() {
  const { AutoModelForSequenceClassification } = await import('@huggingface/transformers');
  return AutoModelForSequenceClassification.from_pretrained(RERANKER_MODEL);
}

let shared: Reranker | undefined;

export function getReranker(): Reranker {
  shared ??= new CrossEncoderReranker();
  return shared;
}

/** Test helper: inject a fake reranker. */
export function setRerankerForTests(r: Reranker | undefined): void {
  shared = r;
}
