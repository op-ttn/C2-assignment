import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyApiKey } from '../../src/auth/apiKeys.js';
import { closePool, getPool } from '../../src/db/pool.js';
import {
  getDocumentSection,
  listSources,
  searchKnowledge,
} from '../../src/services/knowledgeService.js';
import type { AuthContext } from '../../src/shared/types.js';
import { createTestKeys, deleteTestKeys, stackAvailable, type TestKeys } from '../helpers/stack.js';

const ready = await stackAvailable({ needLlm: true });

describe.skipIf(!ready)('knowledge service (needs Postgres + Ollama + ingested data)', () => {
  let keys: TestKeys;
  let hr: AuthContext;
  let finance: AuthContext;
  let general: AuthContext;

  beforeAll(async () => {
    keys = await createTestKeys();
    hr = (await verifyApiKey(keys.hr))!;
    finance = (await verifyApiKey(keys.finance))!;
    general = (await verifyApiKey(keys.general))!;
  });
  afterAll(async () => {
    await deleteTestKeys();
    await closePool();
  });

  it('verifies valid keys and rejects wrong, empty and revoked ones', async () => {
    expect(hr.team).toBe('hr');
    expect(finance.team).toBe('finance');
    expect(general.team).toBe('general');
    expect(await verifyApiKey('ska_not-a-real-key')).toBeNull();
    expect(await verifyApiKey('')).toBeNull();
    expect(await verifyApiKey(undefined)).toBeNull();
    expect(await verifyApiKey(keys.revoked)).toBeNull();
  });

  it('stores only hashes, never raw keys', async () => {
    const { rows } = await getPool().query('SELECT key_hash FROM api_keys WHERE key_hash = $1', [
      keys.hr,
    ]);
    expect(rows).toHaveLength(0);
  });

  it('keeps v1 of the leave policy as not latest', async () => {
    const { rows } = await getPool().query(
      "SELECT version, is_latest FROM documents WHERE doc_id = 'hr-leave-policy' ORDER BY version",
    );
    expect(rows).toEqual([
      { version: '1.0', is_latest: false },
      { version: '2.0', is_latest: true },
    ]);
  });

  it('returns HR salary bands to HR but nothing HR-only to general or finance', async () => {
    const hrHits = await searchKnowledge(hr, 'Band C salary range');
    expect(hrHits[0]?.docId).toBe('hr-salary-bands');
    expect(hrHits[0]?.sectionId).toBe('band-structure');

    for (const caller of [general, finance]) {
      const hits = await searchKnowledge(caller, 'Band C salary range');
      expect(hits.every((h) => !h.docId.startsWith('hr-'))).toBe(true);
      expect(hits).toHaveLength(0);
    }
  });

  it('answers the leave question from v2 (24 days), never v1', async () => {
    const hits = await searchKnowledge(hr, 'How many days of annual leave do I get?');
    expect(hits[0]?.version).toBe('2.0');
    expect(hits[0]?.content).toContain('24 days');
    expect(hits.some((h) => h.version === '1.0')).toBe(false);
  });

  it('returns nothing for a topic that is not in the documents', async () => {
    expect(await searchKnowledge(general, 'policy on pets in the office')).toHaveLength(0);
    expect(await searchKnowledge(general, 'annual leave days')).not.toHaveLength(0);
  });

  it('treats a restricted section and a made-up section identically', async () => {
    const restricted = await getDocumentSection(finance, 'hr-salary-bands', 'band-structure');
    const missing = await getDocumentSection(finance, 'hr-made-up', 'nothing-here');
    expect(restricted).toBeNull();
    expect(missing).toBeNull();
    expect(await getDocumentSection(hr, 'hr-salary-bands', 'band-structure')).not.toBeNull();
    expect(await getDocumentSection(hr, 'hr-leave-policy', 'annual-leave')).toMatchObject({
      version: '2.0',
    });
  });

  it('lists exactly the documents each team may see (latest versions only)', async () => {
    const ids = async (c: AuthContext) => (await listSources(c)).map((s) => s.docId).sort();
    expect(await ids(general)).toHaveLength(5);
    expect(await ids(finance)).toHaveLength(8);
    const hrIds = await ids(hr);
    expect(hrIds).toHaveLength(8);
    expect(hrIds.filter((d) => d === 'hr-leave-policy')).toHaveLength(1);
    expect((await ids(general)).some((d) => d.startsWith('hr-') || d.startsWith('finance-'))).toBe(
      false,
    );
  });
});
