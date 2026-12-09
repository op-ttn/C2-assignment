// Throwaway helper: print the top-5 doc/section for each eval question using the right key's team.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool } from '../src/db/pool.js';
import { retrieveRanked } from '../src/retrieval/retrieve.js';
import { allowedDocTeams } from '../src/auth/teams.js';
import type { Team } from '../src/shared/types.js';

interface Q {
  id: string;
  team: Team;
  question: string;
  expected?: { doc_id: string; section_id: string }[];
}

async function main(): Promise<void> {
  const questions = JSON.parse(readFileSync('eval/questions.json', 'utf8')) as Q[];
  const only = process.argv[2];
  for (const q of questions.filter((x) => !only || x.id === only)) {
    const hits = await retrieveRanked(q.question, allowedDocTeams(q.team));
    console.log(`\n${q.id} [${q.team}] ${q.question}`);
    for (const [i, h] of hits.entries()) {
      console.log(`  ${i + 1}. ${h.score.toFixed(3)} ${h.docId} / ${h.sectionId}`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(closePool);
}
