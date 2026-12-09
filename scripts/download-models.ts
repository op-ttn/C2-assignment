// Run at image build time so the reranker needs no internet at runtime.
import { CrossEncoderReranker } from '../src/retrieval/reranker.js';

const reranker = new CrossEncoderReranker();
const [score] = await reranker.score('test question', ['test passage']);
console.log(`Reranker model downloaded and working (sample score ${score?.toFixed(3)}).`);
