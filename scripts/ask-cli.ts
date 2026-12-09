// Dev helper: npm run ask -- <HR|FINANCE|GENERAL> "question"
// Reads the key from .keys.local, verifies it like the server would, then runs the agent.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgent } from '../src/agent/graph.js';
import { verifyApiKey } from '../src/auth/apiKeys.js';
import { closePool } from '../src/db/pool.js';

function readKey(name: string): string | undefined {
  const text = readFileSync('.keys.local', 'utf8');
  return new RegExp(`^${name}_API_KEY=(.+)$`, 'm').exec(text)?.[1];
}

async function main(): Promise<void> {
  const [who, ...rest] = process.argv.slice(2);
  const question = rest.join(' ');
  if (!who || !question) throw new Error('Usage: npm run ask -- <HR|FINANCE|GENERAL> "question"');
  const auth = await verifyApiKey(readKey(who.toUpperCase()));
  if (!auth) throw new Error('Key is missing, invalid or revoked');
  const result = await runAgent(auth, question);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
