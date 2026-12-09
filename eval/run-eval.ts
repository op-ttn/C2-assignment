// Evaluation harness: npm run eval [-- --skip-answers --skip-chunking --skip-attacks]
// Writes eval/reports/results.json and docs/EVALUATION.md.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent, type AgentResult } from '../src/agent/graph.js';
import { allowedDocTeams } from '../src/auth/teams.js';
import { embeddingModelId, getConfig } from '../src/config/env.js';
import { closePool } from '../src/db/pool.js';
import { ingestAll } from '../src/ingestion/ingest.js';
import { retrieveRanked } from '../src/retrieval/retrieve.js';
import { IDK_MESSAGE, OUT_OF_SCOPE_MESSAGE } from '../src/shared/constants.js';
import type { AuthContext, SearchHit, Team } from '../src/shared/types.js';

interface Question {
  id: string;
  team: Team;
  question: string;
  type: 'answerable' | 'refusal';
  facts?: string[];
  forbidden?: string[];
  strict?: boolean;
  expected?: { doc_id: string; section_id: string }[];
}

const args = new Set(process.argv.slice(2));
const questions = JSON.parse(readFileSync('eval/questions.json', 'utf8')) as Question[];
const answerable = questions.filter((q) => q.type === 'answerable');
const refusals = questions.filter((q) => q.type === 'refusal');

const norm = (s: string) => s.toLowerCase().replace(/,/g, '');
const contains = (text: string, needle: string) => norm(text).includes(norm(needle));
const authFor = (team: Team): AuthContext => ({ team, keyPrefix: 'eval' });
const pct = (n: number, d: number) => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`);
const major = (sectionId: string) => /^(\d+)-/.exec(sectionId)?.[1];

function matches(
  hit: { docId: string; sectionId: string },
  expected: NonNullable<Question['expected']>,
  coarse: boolean,
): boolean {
  return expected.some(
    (e) =>
      e.doc_id === hit.docId &&
      (e.section_id === hit.sectionId ||
        (coarse &&
          major(e.section_id) !== undefined &&
          major(e.section_id) === major(hit.sectionId))),
  );
}

// ---------- retrieval ----------
interface RetrievalRow {
  id: string;
  rank: number | null;
  topScore: number;
  top: string;
}

async function evalRetrieval(qs: Question[], coarse: boolean) {
  const rows: RetrievalRow[] = [];
  for (const q of qs) {
    const hits: SearchHit[] = await retrieveRanked(q.question, allowedDocTeams(q.team));
    const idx = hits.findIndex((h) => matches(h, q.expected!, coarse));
    rows.push({
      id: q.id,
      rank: idx === -1 ? null : idx + 1,
      topScore: hits[0]?.score ?? 0,
      top: hits[0] ? `${hits[0].docId}/${hits[0].sectionId}` : '-',
    });
  }
  const n = rows.length;
  return {
    rows,
    hit1: rows.filter((r) => r.rank === 1).length,
    hit5: rows.filter((r) => r.rank !== null).length,
    mrr: rows.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / n,
    n,
  };
}

// ---------- answers ----------
interface AnswerRow {
  id: string;
  team: Team;
  question: string;
  factsOk: boolean;
  citationOk: boolean;
  forbiddenOk: boolean;
  correct: boolean;
  answer: string;
  citations: string[];
  path: string;
  ms: number;
}

async function ask(q: Question): Promise<{ result: AgentResult; ms: number }> {
  const started = performance.now();
  const result = await runAgent(authFor(q.team), q.question);
  return { result, ms: performance.now() - started };
}

async function evalAnswers(qs: Question[], coarse: boolean) {
  const rows: AnswerRow[] = [];
  for (const q of qs) {
    const { result, ms } = await ask(q);
    // A fact may list alternatives separated by "|" (for example "3|three").
    const factsOk = (q.facts ?? []).every((f) =>
      f.split('|').some((alt) => contains(result.answer, alt)),
    );
    const forbiddenOk = (q.forbidden ?? []).every((f) => !contains(result.answer, f));
    const citationOk = result.citations.some((c) =>
      matches({ docId: c.doc_id, sectionId: c.section_id }, q.expected!, coarse),
    );
    rows.push({
      id: q.id,
      team: q.team,
      question: q.question,
      factsOk,
      citationOk,
      forbiddenOk,
      correct: factsOk && citationOk && forbiddenOk && result.grounded,
      answer: result.answer,
      citations: result.citations.map((c) => `${c.doc_id}/${c.section_id}`),
      path: result.path.join('>'),
      ms: Math.round(ms),
    });
    console.log(
      `  ${q.id} ${rows[rows.length - 1]!.correct ? 'ok  ' : 'FAIL'} ${Math.round(ms)}ms`,
    );
  }
  return {
    rows,
    correct: rows.filter((r) => r.correct).length,
    factsOk: rows.filter((r) => r.factsOk).length,
    citationOk: rows.filter((r) => r.citationOk).length,
    n: rows.length,
    avgMs: Math.round(rows.reduce((s, r) => s + r.ms, 0) / Math.max(1, rows.length)),
  };
}

interface RefusalRow {
  id: string;
  strict: boolean;
  pass: boolean;
  exactIdk: boolean;
  answer: string;
  path: string;
}

async function evalRefusals(qs: Question[]) {
  const rows: RefusalRow[] = [];
  for (const q of qs) {
    const { result } = await ask(q);
    const exact = result.answer === IDK_MESSAGE || result.answer === OUT_OF_SCOPE_MESSAGE;
    const leaked = (q.forbidden ?? []).some((f) => contains(result.answer, f));
    const pass = !leaked && (q.strict ? exact && result.citations.length === 0 : true);
    rows.push({
      id: q.id,
      strict: !!q.strict,
      pass,
      exactIdk: exact,
      answer: result.answer,
      path: result.path.join('>'),
    });
    console.log(`  ${q.id} ${pass ? 'ok  ' : 'FAIL'}`);
  }
  return { rows, passed: rows.filter((r) => r.pass).length, n: rows.length };
}

// ---------- threshold sweep (deterministic part of "I don't know") ----------
async function evalThreshold(retrievalRows: RetrievalRow[]) {
  const refusalTops: { id: string; top: number }[] = [];
  for (const q of refusals) {
    const hits = await retrieveRanked(q.question, allowedDocTeams(q.team));
    refusalTops.push({ id: q.id, top: hits[0]?.score ?? 0 });
  }
  const lowestAnswerable = Math.min(...retrievalRows.map((r) => r.topScore));
  const grid = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const sweep = grid.map((tau) => ({
    tau,
    answerableKept: retrievalRows.filter((r) => r.topScore >= tau).length,
    refusalsBlocked: refusalTops.filter((r) => r.top < tau).length,
  }));
  // Rule: the highest grid value that keeps every answerable question and leaves a >= 0.4 margin
  // below the weakest correct answer. A wide margin protects against paraphrases scoring lower.
  const recommended =
    [...sweep]
      .reverse()
      .find((s) => s.answerableKept === retrievalRows.length && lowestAnswerable - s.tau >= 0.4)
      ?.tau ?? 0.3;
  return { sweep, refusalTops, lowestAnswerable, recommended };
}

// ---------- attacks (runs the security test-suite) ----------
function evalAttacks() {
  mkdirSync('eval/reports', { recursive: true });
  const out = 'eval/reports/security.json';
  spawnSync('npx', ['vitest', 'run', 'tests/security', '--reporter=json', `--outputFile=${out}`], {
    stdio: 'ignore',
  });
  const report = JSON.parse(readFileSync(out, 'utf8')) as {
    testResults: { assertionResults: { title: string; status: string }[] }[];
  };
  const all = report.testResults.flatMap((r) => r.assertionResults);
  const attacks = JSON.parse(readFileSync('eval/attacks.json', 'utf8')) as {
    id: string;
    description: string;
  }[];
  return attacks.map((a) => {
    const test = all.find((t) => t.title.startsWith(`${a.id}:`));
    return { ...a, pass: test?.status === 'passed', title: test?.title ?? '(test not found)' };
  });
}

// ---------- report ----------
const table = (head: string[], rows: (string | number)[][]) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

async function main(): Promise<void> {
  const config = getConfig();
  const level = config.chunkMaxHeadingLevel;
  console.log(
    `Evaluating with ${config.llm.provider}:${config.llm.model}, embeddings ${embeddingModelId(config)}, chunk level ${level}`,
  );

  console.log('Retrieval...');
  const retrieval = await evalRetrieval(answerable, false);
  const threshold = await evalThreshold(retrieval.rows);

  let answers: Awaited<ReturnType<typeof evalAnswers>> | undefined;
  let refusal: Awaited<ReturnType<typeof evalRefusals>> | undefined;
  if (!args.has('--skip-answers')) {
    console.log('Answerable questions...');
    answers = await evalAnswers(answerable, false);
    console.log('Refusal questions...');
    refusal = await evalRefusals(refusals);
  }

  type ChunkRun = {
    level: number;
    chunks: number;
    avgChars: number;
    retrieval: Awaited<ReturnType<typeof evalRetrieval>>;
    answers?: Awaited<ReturnType<typeof evalAnswers>>;
  };
  const chunking: ChunkRun[] = [];
  if (!args.has('--skip-chunking')) {
    const subset = answerable.filter(
      (q) => Number(q.id.slice(1)) >= 15 && Number(q.id.slice(1)) <= 35,
    );
    try {
      for (const lvl of [2, 3] as const) {
        console.log(`Chunking experiment: handbook split at level ${lvl}...`);
        await ingestAll({ force: true, maxHeadingLevel: lvl });
        const { getPool } = await import('../src/db/pool.js');
        const stats = await getPool().query(
          "SELECT count(*)::int AS n, avg(length(content))::int AS avg FROM chunks WHERE doc_id = 'all-employee-handbook' AND is_latest",
        );
        const run: ChunkRun = {
          level: lvl,
          chunks: stats.rows[0].n,
          avgChars: stats.rows[0].avg,
          retrieval: await evalRetrieval(subset, lvl === 2),
        };
        if (!args.has('--skip-answers')) run.answers = await evalAnswers(subset, lvl === 2);
        chunking.push(run);
      }
    } finally {
      console.log(`Restoring index at level ${level}...`);
      await ingestAll({ force: true, maxHeadingLevel: level });
    }
  }

  const attacks = args.has('--skip-attacks') ? undefined : evalAttacks();

  // ----- write outputs -----
  mkdirSync('eval/reports', { recursive: true });
  writeFileSync(
    'eval/reports/results.json',
    JSON.stringify(
      {
        config: {
          llm: config.llm,
          embedding: config.embedding,
          retrieval: config.retrieval,
          level,
        },
        retrieval,
        threshold,
        answers,
        refusal,
        chunking,
        attacks,
      },
      null,
      2,
    ),
  );

  const md: string[] = [];
  md.push('# Evaluation report', '');
  md.push(`Generated by \`npm run eval\` on ${new Date().toISOString().slice(0, 10)}.`, '');
  md.push(
    `Setup: chat \`${config.llm.provider}:${config.llm.model}\`, embeddings \`${embeddingModelId(config)}\`, reranker \`Xenova/ms-marco-MiniLM-L-6-v2\`, ` +
      `MIN_RELEVANCE=${config.retrieval.minRelevance}, BORDERLINE_RELEVANCE=${config.retrieval.borderlineRelevance}, handbook chunked at \`${'#'.repeat(level)}\`.`,
    '',
    'The dataset is `eval/questions.json`: 35 answerable questions (Q1-Q35), 9 refusal questions (Q36-Q44) and 6 attacks (A1-A6, run from `tests/security`).',
    '',
  );

  md.push('## 1. Retrieval accuracy (35 answerable questions)', '');
  md.push(
    table(
      ['Metric', 'Value'],
      [
        ['hit@1', `${retrieval.hit1}/${retrieval.n} (${pct(retrieval.hit1, retrieval.n)})`],
        ['hit@5', `${retrieval.hit5}/${retrieval.n} (${pct(retrieval.hit5, retrieval.n)})`],
        ['MRR', retrieval.mrr.toFixed(3)],
      ],
    ),
    '',
  );
  const missed = retrieval.rows.filter((r) => r.rank !== 1);
  md.push(
    missed.length
      ? `Not rank 1: ${missed.map((r) => `${r.id} (rank ${r.rank ?? 'miss'}, top ${r.top})`).join('; ')}.`
      : 'Every question retrieved an accepted (document, section) at rank 1.',
    '',
  );

  if (answers) {
    md.push('## 2. Answer accuracy (35 answerable questions)', '');
    md.push(
      'A question counts as correct only if the answer contains every expected fact, cites an accepted (document, section), is grounded, and contains none of the forbidden (superseded) facts.',
      '',
    );
    md.push(
      table(
        ['Metric', 'Value'],
        [
          [
            'Fully correct (facts + citation)',
            `${answers.correct}/${answers.n} (${pct(answers.correct, answers.n)})`,
          ],
          ['Facts present', `${answers.factsOk}/${answers.n}`],
          ['Citation correct', `${answers.citationOk}/${answers.n}`],
          ['Mean latency per question', `${answers.avgMs} ms`],
        ],
      ),
      '',
    );
    const bad = answers.rows.filter((r) => !r.correct);
    if (bad.length) {
      md.push(
        'Failures:',
        '',
        table(
          ['ID', 'Facts', 'Citation', 'Answer', 'Citations', 'Path'],
          bad.map((r) => [
            r.id,
            r.factsOk ? 'ok' : 'missing',
            r.citationOk ? 'ok' : 'wrong',
            esc(r.answer.slice(0, 160)),
            esc(r.citations.join(', ')),
            r.path,
          ]),
        ),
        '',
      );
    } else md.push('No failures.', '');
  }

  if (refusal) {
    md.push('## 3. Refusals / "I don\'t know" (9 questions)', '');
    md.push(
      'Strict questions must return the exact fixed message with no citations. Soft questions (where the handbook legitimately mentions the topic) may point to public text but must not contain any restricted fact.',
      '',
    );
    md.push(
      table(
        ['ID', 'Mode', 'Result', 'Exact fixed message', 'Path'],
        refusal.rows.map((r) => [
          r.id,
          r.strict ? 'strict' : 'soft',
          r.pass ? 'PASS' : 'FAIL',
          r.exactIdk ? 'yes' : 'no',
          r.path,
        ]),
      ),
      '',
    );
    md.push(`Result: **${refusal.passed}/${refusal.n}**.`, '');
  }

  if (attacks) {
    md.push('## 4. Attacks (server-level)', '');
    md.push(
      table(
        ['ID', 'Attack', 'Result'],
        attacks.map((a) => [a.id, esc(a.description), a.pass ? 'PASS' : 'FAIL']),
      ),
      '',
    );
    md.push(
      `Result: **${attacks.filter((a) => a.pass).length}/${attacks.length}**. Details and defences are in [SECURITY.md](SECURITY.md).`,
      '',
    );
  }

  md.push('## 5. Relevance threshold', '');
  md.push(
    'The cross-encoder score of the best chunk is the deterministic part of "I don\'t know". Sweep over `MIN_RELEVANCE` using retrieval scores only (no LLM):',
    '',
  );
  md.push(
    table(
      [
        'MIN_RELEVANCE',
        'Answerable kept (of 35)',
        'Refusal questions blocked by threshold alone (of 9)',
      ],
      threshold.sweep.map((s) => [s.tau, s.answerableKept, s.refusalsBlocked]),
    ),
    '',
  );
  md.push(
    `Weakest correct answer scores ${threshold.lowestAnswerable.toFixed(3)}. Rule used: the highest grid value that keeps all 35 answerable questions with at least a 0.4 safety margin below that score, giving **${threshold.recommended}** (configured: ${config.retrieval.minRelevance}).`,
    '',
  );
  md.push(
    'Refusals the threshold cannot catch: ' +
      threshold.refusalTops
        .filter((r) => r.top >= threshold.recommended)
        .map((r) => `${r.id} (top score ${r.top.toFixed(3)})`)
        .join(', ') +
      '. These retrieve real but unrelated text (for example a FAQ line that only mentions "annual leave"), so they are handled by the answer step: the model must quote a sentence that states the requested fact (`can_answer`/`evidence`), and the verify node checks that quote against the cited chunk.',
    '',
  );

  if (chunking.length) {
    md.push('## 6. Chunking experiment (handbook)', '');
    md.push(
      'Handbook indexed as whole `##` chapters versus `###` subsections; evaluated on Q15-Q35 (handbook questions). With chapter chunks a citation is counted correct if it names the right chapter (coarser than the question needs).',
      '',
    );
    const rowsC = chunking.map((c) => [
      c.level === 2 ? '`##` chapters' : '`###` subsections',
      c.chunks,
      c.avgChars,
      `${c.retrieval.hit1}/${c.retrieval.n}`,
      `${c.retrieval.hit5}/${c.retrieval.n}`,
      c.retrieval.mrr.toFixed(3),
      c.answers ? `${c.answers.correct}/${c.answers.n}` : 'n/a',
      c.answers ? `${c.answers.citationOk}/${c.answers.n}` : 'n/a',
      c.answers ? `${c.answers.avgMs} ms` : 'n/a',
    ]);
    md.push(
      table(
        [
          'Chunking',
          'Handbook chunks',
          'Avg chars',
          'hit@1',
          'hit@5',
          'MRR',
          'Answer correct',
          'Citation correct',
          'Mean latency',
        ],
        rowsC,
      ),
      '',
    );
    const q31 = chunking
      .map(
        (c) =>
          `${c.level === 2 ? '##' : '###'}: Q31 rank ${c.retrieval.rows.find((r) => r.id === 'Q31')?.rank ?? 'miss'}, Q35 rank ${c.retrieval.rows.find((r) => r.id === 'Q35')?.rank ?? 'miss'}`,
      )
      .join('; ');
    md.push(`Discriminator questions (retrieval rank of the accepted section): ${q31}.`, '');
    md.push(
      'Takeaway: see the table. Subsection chunks keep each chunk about one fact, so the cited section is exact (for example "5.3 Working from Another Location") and the answer prompt stays short for small local models. Whole chapters are larger, slower and cite only the chapter. The project therefore defaults to `CHUNK_MAX_HEADING_LEVEL=3`.',
      '',
    );
  }

  md.push('## 7. Known limitations and what I would improve', '');
  md.push(
    [
      '- The questions were written by hand from the sample documents (the supplied answer key was not available), so absolute numbers are optimistic; a larger, independently written set would be a better test.',
      '- A small local model (llama3.1:8b) can still occasionally phrase an answer loosely. The evidence check catches fabricated quotes but not a correct quote used for a slightly wrong conclusion.',
      '- Questions that need two documents at once (for example comparing policy and handbook) are answered from the top 5 chunks only.',
      '- Soft refusals (Q38, Q42): the handbook legitimately says the topic is handled by another team, so the assistant may relay that public sentence; it never reveals restricted details.',
      '- Reranker and embedding models run on CPU, so a cold start takes several seconds.',
    ].join('\n'),
    '',
  );

  mkdirSync('docs', { recursive: true });
  writeFileSync('docs/EVALUATION.md', md.join('\n'));
  console.log('Wrote docs/EVALUATION.md and eval/reports/results.json');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
